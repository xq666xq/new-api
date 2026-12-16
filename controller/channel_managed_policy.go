/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/

package controller

import (
	"fmt"
	"sort"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// runChannelManagedPolicy applies the channel-managed policy after a monitor
// sweep. It is best-effort: any error is logged and the sweep still succeeds,
// because a policy hiccup must not fail probing itself. It has two independent
// stages, each gated by its own master switch in the managed-policy setting:
//
//   - Ban/recover: a symmetric-confirmation circuit breaker per (channel, model).
//     A model's probe outcome must disagree with its current stable state for
//     ConfirmCount consecutive probes before the engine flips it (bans an active
//     model, or recovers a banned one). A single agreeing probe resets the count.
//
//   - Speed up/downgrade: per model, rank the managed channels by their recent
//     mean TTFT and cluster channels whose means are within a configurable
//     relative gap into the same priority tier (fastest tier keeps the highest
//     priority). Banned pairs and pairs without enough TTFT samples are excluded.
//
// Both stages mutate ability rows (enabled / priority) and persist their decision
// in ChannelManagedState so it survives ability-table rebuilds (see
// ReplayManagedAbilities). Only channels with Managed=true participate.
func runChannelManagedPolicy() {
	setting := operation_setting.GetManagedPolicySetting()
	if !setting.BanEnabled && !setting.SpeedEnabled {
		return
	}

	configs, err := model.GetManagedChannelMonitorConfigs()
	if err != nil {
		common.SysError("managed policy: failed to load managed configs: " + err.Error())
		return
	}
	if len(configs) == 0 {
		return
	}

	abilitiesChanged := false

	if setting.BanEnabled {
		if applyManagedBanStage(configs, setting) {
			abilitiesChanged = true
		}
	}

	if setting.SpeedEnabled {
		if applyManagedSpeedStage(configs, setting) {
			abilitiesChanged = true
		}
	}

	// Refresh the memory-cache overlay so the new bans/priorities take effect on
	// the selection path immediately instead of waiting for the periodic sync.
	if abilitiesChanged {
		model.InitChannelCache()
	}
}

// managedModelPair identifies one monitored (channel, model) unit of work.
type managedModelPair struct {
	channelID int
	channelNm string
	model     string
}

// isSingleModelChannel reports whether the channel logically exposes exactly
// one model. Empty entries and duplicates do not turn a single-model channel
// into a multi-model channel.
func isSingleModelChannel(channel *model.Channel) bool {
	if channel == nil {
		return false
	}
	models := make(map[string]struct{})
	for _, modelName := range channel.GetModels() {
		modelName = strings.TrimSpace(modelName)
		if modelName == "" {
			continue
		}
		models[modelName] = struct{}{}
		if len(models) > 1 {
			return false
		}
	}
	return len(models) == 1
}

// managedFlipEvent records one ban/recover flip so the ban stage can defer
// notification and aggregate every flip from the same policy sweep by action.
// A shared upstream can make many channels and models rise or fall together;
// batching keeps the whole sweep to at most one ban alert and one recovery alert.
type managedFlipEvent struct {
	pair   managedModelPair
	action string // "banned" or "recovered"
	reason string
	state  *model.ChannelManagedState
	latest *model.ChannelMonitorResult
}

// collectManagedPairs expands the managed configs into their monitored models,
// keeping only models the channel still actually serves (mirrors the guard the
// status page uses so a stale monitored-model entry is ignored).
func collectManagedPairs(configs []*model.ChannelMonitorConfig) []managedModelPair {
	pairs := make([]managedModelPair, 0)
	for _, config := range configs {
		channel, err := model.GetChannelById(config.ChannelId, false)
		if err != nil || channel == nil {
			continue
		}
		available := channel.GetModels()
		availableSet := make(map[string]struct{}, len(available))
		for _, m := range available {
			availableSet[m] = struct{}{}
		}
		seen := make(map[string]struct{})
		for _, modelName := range config.GetMonitoredModels() {
			if modelName == "" {
				continue
			}
			if _, ok := availableSet[modelName]; !ok {
				continue
			}
			if _, ok := seen[modelName]; ok {
				continue
			}
			seen[modelName] = struct{}{}
			pairs = append(pairs, managedModelPair{
				channelID: config.ChannelId,
				channelNm: channel.Name,
				model:     modelName,
			})
		}
	}
	return pairs
}

// applyManagedBanStage runs the circuit breaker for every managed (channel,
// model) pair and returns whether any ability enable/disable was applied. Flip
// notifications are deferred and aggregated by action across the whole sweep so
// simultaneous failures or recoveries produce one card instead of one per model
// or channel.
func applyManagedBanStage(configs []*model.ChannelMonitorConfig, setting *operation_setting.ManagedPolicySetting) bool {
	pairs := collectManagedPairs(configs)
	events := make([]managedFlipEvent, 0)
	for _, pair := range pairs {
		if event := applyBanForPair(pair, setting); event != nil {
			events = append(events, *event)
		}
	}
	notifyManagedFlips(events)
	return len(events) > 0
}

// applyBanForPair advances the confirmation counter for one pair from its most
// recent probe and flips ban state when the threshold is reached. It returns a
// non-nil flip event (for the caller to aggregate and notify) exactly when an
// ability status change was applied, and nil otherwise.
func applyBanForPair(pair managedModelPair, setting *operation_setting.ManagedPolicySetting) *managedFlipEvent {
	latest, err := model.GetLatestChannelMonitorResult(pair.channelID, pair.model)
	if err != nil {
		common.SysError(fmt.Sprintf("managed policy: latest result lookup failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
		return nil
	}
	if latest == nil {
		return nil // no probe yet, nothing to decide on
	}

	state, err := model.GetChannelManagedState(pair.channelID, pair.model)
	if err != nil {
		common.SysError(fmt.Sprintf("managed policy: state lookup failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
		return nil
	}
	if state == nil {
		state = &model.ChannelManagedState{
			ChannelId: pair.channelID,
			ModelName: pair.model,
			BanState:  model.ManagedBanStateActive,
		}
	}

	// A single-model managed channel mirrors its only model's ban state at the
	// channel level. Multi-model channels stay model-scoped: banning one model
	// never takes the whole channel down.
	channel, channelErr := model.GetChannelById(pair.channelID, false)
	if channelErr != nil || channel == nil {
		common.SysError(fmt.Sprintf("managed policy: channel lookup failed channel=%d model=%s: %v", pair.channelID, pair.model, channelErr))
		return nil
	}
	channelDisabled := channel.Status != common.ChannelStatusEnabled
	singleModelChannel := isSingleModelChannel(channel)

	// channelStatusManaged decides whether this pair's health may move the channel
	// status. A single-model channel always mirrors its only model. A multi-model
	// channel is model-scoped, with one exception: the legacy channel-level
	// auto-disable takes the whole channel down over a single model's forwarding
	// error, and nothing else lifts it again — re-enabling an ability row cannot
	// make a disabled channel routable. The system made that call, so the policy
	// engine owns undoing it once a model probes healthy again. A manual disable is
	// administrator intent and is never overridden.
	channelStatusManaged := singleModelChannel || channel.Status == common.ChannelStatusAutoDisabled

	// Idempotency + confirmation spacing. The engine runs once per ~15s sweep but
	// a pair may not have a fresh probe every sweep, so guard against counting the
	// same probe twice and against counting probes closer together than the
	// configured confirmation interval. A probe only advances the counter when it
	// is newer than the last counted probe by at least the interval. Agreement
	// (see below) still resets immediately regardless of spacing, so recovery is
	// never delayed by a stale interval gate.
	interval := int64(setting.BanConfirmIntervalSeconds)
	if interval < operation_setting.ManagedConfirmIntervalFloorSeconds {
		interval = operation_setting.ManagedConfirmIntervalFloorSeconds
	}

	// Probe "agrees" with the stable state when a success matches active or a
	// failure matches banned. Agreement resets the confirmation counter; only
	// sustained disagreement drives a flip.
	stableIsActive := state.BanState != model.ManagedBanStateBanned
	if channelStatusManaged {
		stableIsActive = !channelDisabled && stableIsActive
	}
	agrees := latest.Success == stableIsActive
	if agrees {
		if state.ConfirmCount != 0 {
			state.ConfirmCount = 0
			state.LastConfirmProbeAt = latest.CheckedAt
			if err := model.UpsertChannelManagedState(state); err != nil {
				common.SysError(fmt.Sprintf("managed policy: reset confirmation state failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
			}
		}
		return nil
	}

	// Disagreeing probe. Only count it if it is a new probe spaced at least
	// `interval` seconds after the last one we counted; otherwise wait for a
	// fresh, sufficiently-spaced probe. This also makes re-running the engine on
	// the same probe a no-op (CheckedAt unchanged).
	if state.LastConfirmProbeAt != 0 && latest.CheckedAt-state.LastConfirmProbeAt < interval {
		return nil
	}

	state.ConfirmCount++
	state.LastConfirmProbeAt = latest.CheckedAt
	threshold := setting.ConfirmCount
	if threshold < 1 {
		threshold = 1
	}
	if state.ConfirmCount < threshold {
		// Not yet confirmed; persist the running count and wait for more probes.
		if err := model.UpsertChannelManagedState(state); err != nil {
			common.SysError(fmt.Sprintf("managed policy: persist confirmation state failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
		}
		return nil
	}

	// Threshold reached: flip the stable state and apply it to the ability rows.
	// The flip is reported back to the caller as a managedFlipEvent so it can be
	// aggregated with every same-action flip in this sweep.
	now := common.GetTimestamp()
	if stableIsActive {
		// active -> banned: disable this model on this channel.
		enabled := false
		state.BanState = model.ManagedBanStateBanned
		state.LastBanAt = now
		state.ConfirmCount = 0
		if err := model.ApplyChannelManagedAbilityState(state, &enabled, nil); err != nil {
			common.SysError(fmt.Sprintf("managed policy: disable ability failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
			return nil
		}
		if singleModelChannel {
			if !model.UpdateChannelStatus(pair.channelID, "", common.ChannelStatusAutoDisabled, "managed policy banned the channel's only model") {
				common.SysError(fmt.Sprintf("managed policy: disable single-model channel failed channel=%d model=%s", pair.channelID, pair.model))
			}
		}
		return &managedFlipEvent{pair: pair, action: "banned", reason: "连续探测失败达到确认次数", state: state, latest: latest}
	}

	// banned -> active: re-enable this model on this channel.
	enabled := true
	state.BanState = model.ManagedBanStateActive
	state.LastRecoverAt = now
	state.ConfirmCount = 0
	if err := model.ApplyChannelManagedAbilityState(state, &enabled, nil); err != nil {
		common.SysError(fmt.Sprintf("managed policy: enable ability failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
		return nil
	}
	// Lift the channel-level disable when this pair owns the channel status: a
	// single-model channel mirrors its only model, and an auto-disabled multi-model
	// channel is a system decision the engine may now undo since the model probes
	// healthy. ReplayManagedAbilities immediately re-applies every other model's
	// ban and speed tier, so re-enabling the channel cannot resurrect a model the
	// policy still considers banned. A manually disabled channel is left alone.
	if channelStatusManaged && channelDisabled {
		if !model.UpdateChannelStatus(pair.channelID, "", common.ChannelStatusEnabled, "") {
			common.SysError(fmt.Sprintf("managed policy: recover single-model channel failed channel=%d model=%s", pair.channelID, pair.model))
		} else if err := model.ReplayManagedAbilities(nil, pair.channelID); err != nil {
			common.SysError(fmt.Sprintf("managed policy: replay abilities after channel recover failed channel=%d: %v", pair.channelID, err))
		}
	}
	return &managedFlipEvent{pair: pair, action: "recovered", reason: "连续探测成功达到确认次数", state: state, latest: latest}
}

// applyManagedSpeedStage ranks channels per model by recent mean TTFT and assigns
// clustered priority tiers. Returns whether any ability priority was changed.
func applyManagedSpeedStage(configs []*model.ChannelMonitorConfig, setting *operation_setting.ManagedPolicySetting) bool {
	pairs := collectManagedPairs(configs)

	// Group pairs by model so ranking is within one model across channels.
	byModel := make(map[string][]managedModelPair)
	for _, pair := range pairs {
		byModel[pair.model] = append(byModel[pair.model], pair)
	}

	changed := false
	for modelName, modelPairs := range byModel {
		if applySpeedForModel(modelName, modelPairs, setting) {
			changed = true
		}
	}
	return changed
}

// speedSample is a channel's mean-TTFT datapoint for one model.
type speedSample struct {
	pair    managedModelPair
	meanMs  float64
	hasData bool
}

// applySpeedForModel clusters the ranked channels for one model into priority
// tiers and writes the tier priority onto each ability. Channels that are banned
// or lack enough TTFT samples keep their current priority (they are not ranked).
func applySpeedForModel(modelName string, pairs []managedModelPair, setting *operation_setting.ManagedPolicySetting) bool {
	window := setting.SpeedWindow
	if window < 1 {
		window = 1
	}

	// Gather ranked candidates: enabled (not banned) pairs with enough samples.
	samples := make([]speedSample, 0, len(pairs))
	for _, pair := range pairs {
		state, err := model.GetChannelManagedState(pair.channelID, pair.model)
		if err != nil {
			common.SysError(fmt.Sprintf("managed policy: speed state lookup failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
			continue
		}
		// Banned pairs are excluded from ranking; their priority is meaningless
		// while disabled and they re-enter ranking after recovery.
		if state != nil && state.BanState == model.ManagedBanStateBanned {
			continue
		}
		mean, count, err := model.GetRecentTtftMean(pair.channelID, pair.model, window)
		if err != nil {
			common.SysError(fmt.Sprintf("managed policy: ttft mean failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
			continue
		}
		if count == 0 {
			// Not enough data yet: leave this pair's priority untouched.
			continue
		}
		samples = append(samples, speedSample{pair: pair, meanMs: mean, hasData: true})
	}

	if len(samples) < 2 {
		// Ranking needs at least two comparable channels to be meaningful.
		return false
	}

	// Sort fastest (lowest TTFT) first.
	sort.Slice(samples, func(i, j int) bool {
		return samples[i].meanMs < samples[j].meanMs
	})

	// Cluster into tiers: start a new (lower) tier whenever the next channel's
	// mean exceeds the previous tier's reference mean by more than the relative
	// gap. Channels within the gap share a tier and keep weight-based balancing.
	gap := float64(setting.TierDiffPercent)
	if gap < 0 {
		gap = 0
	}
	tiers := clusterSpeedTiers(samples, gap)

	// Assign descending priorities to tiers. The highest tier gets the top
	// priority; each lower tier gets a strictly smaller value so the selection
	// path treats them as separate retry levels.
	changed := false
	basePriority := int64(len(tiers)) // e.g. 3 tiers -> priorities 3,2,1
	for tierIdx, tier := range tiers {
		tierPriority := basePriority - int64(tierIdx)
		for _, sample := range tier {
			if applyManagedPriority(sample.pair, tierPriority) {
				changed = true
			}
		}
	}
	return changed
}

// clusterSpeedTiers groups speed-sorted samples into tiers. A new tier begins
// when a sample's mean exceeds the current tier's anchor mean by more than
// gapPercent (relative). Samples must already be sorted fastest-first.
func clusterSpeedTiers(samples []speedSample, gapPercent float64) [][]speedSample {
	tiers := make([][]speedSample, 0)
	if len(samples) == 0 {
		return tiers
	}
	current := []speedSample{samples[0]}
	anchor := samples[0].meanMs
	for _, sample := range samples[1:] {
		threshold := anchor * (1 + gapPercent/100)
		if sample.meanMs > threshold {
			// Gap too large: close the current tier and open a new one anchored
			// at this sample.
			tiers = append(tiers, current)
			current = []speedSample{sample}
			anchor = sample.meanMs
		} else {
			current = append(current, sample)
		}
	}
	tiers = append(tiers, current)
	return tiers
}

// applyManagedPriority sets the ability priority for one (channel, model) pair to
// the tier priority, snapshotting the original priority on first management so an
// upgrade can restore it. Returns whether the ability priority actually changed.
func applyManagedPriority(pair managedModelPair, priority int64) bool {
	state, err := model.GetChannelManagedState(pair.channelID, pair.model)
	if err != nil {
		common.SysError(fmt.Sprintf("managed policy: priority state lookup failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
		return false
	}
	if state == nil {
		state = &model.ChannelManagedState{
			ChannelId: pair.channelID,
			ModelName: pair.model,
			BanState:  model.ManagedBanStateActive,
		}
	}

	// If already managed at this priority, nothing to do.
	if state.PriorityManaged && state.ManagedPriority == priority {
		return false
	}

	// Snapshot the pre-policy priority the first time we take over this pair.
	if !state.PriorityManaged {
		original, err := model.GetChannelModelAbilityPriority(pair.channelID, pair.model)
		if err != nil {
			common.SysError(fmt.Sprintf("managed policy: original priority lookup failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
			return false
		}
		state.OriginalPriority = original
	}

	state.PriorityManaged = true
	state.ManagedPriority = priority
	if err := model.ApplyChannelManagedAbilityState(state, nil, &priority); err != nil {
		common.SysError(fmt.Sprintf("managed policy: set priority failed channel=%d model=%s: %v", pair.channelID, pair.model, err))
		return false
	}
	return true
}

// managedFlipChannelGroup keeps the affected models of one channel together in
// first-seen order for notification rendering.
type managedFlipChannelGroup struct {
	channelID int
	channelNm string
	events    []managedFlipEvent
}

// groupManagedFlipsByAction partitions one policy sweep into stable action
// batches. The caller consequently emits at most one ban notification and one
// recovery notification for the whole sweep.
func groupManagedFlipsByAction(events []managedFlipEvent) [][]managedFlipEvent {
	groups := make(map[string][]managedFlipEvent)
	order := make([]string, 0, 2)
	for _, event := range events {
		if _, ok := groups[event.action]; !ok {
			order = append(order, event.action)
		}
		groups[event.action] = append(groups[event.action], event)
	}

	result := make([][]managedFlipEvent, 0, len(order))
	for _, action := range order {
		result = append(result, groups[action])
	}
	return result
}

// groupManagedFlipsByChannel prepares one action batch for display, preserving
// the order channels and their models first appeared in the sweep.
func groupManagedFlipsByChannel(events []managedFlipEvent) []managedFlipChannelGroup {
	groups := make(map[int]int)
	result := make([]managedFlipChannelGroup, 0)
	for _, event := range events {
		index, ok := groups[event.pair.channelID]
		if !ok {
			index = len(result)
			groups[event.pair.channelID] = index
			result = append(result, managedFlipChannelGroup{
				channelID: event.pair.channelID,
				channelNm: event.pair.channelNm,
			})
		}
		result[index].events = append(result[index].events, event)
	}
	return result
}

// notifyManagedFlips aggregates all ban/recover flips from one policy sweep by
// action. Simultaneous failures across channels therefore produce one ban alert,
// while simultaneous recoveries produce one separate recovery alert.
func notifyManagedFlips(events []managedFlipEvent) {
	for _, batch := range groupManagedFlipsByAction(events) {
		notifyManagedFlipBatch(batch)
	}
}

// notifyManagedFlipBatch fans one action batch out to the configured channel
// watchers and the optional DingTalk action card. Both paths are
// best-effort and never interrupt the policy sweep.
func notifyManagedFlipBatch(batch []managedFlipEvent) {
	notifyType, subject, content := buildManagedRootNotification(batch)
	if notifyType == "" {
		return
	}
	service.NotifyChannelWatchers(notifyType, func(string) (string, string) {
		return subject, content
	})
	notifyManagedFlipBatchDingTalk(batch)
}

// buildManagedRootNotification composes the non-DingTalk notification for one
// action batch, listing every affected channel and its models.
func buildManagedRootNotification(batch []managedFlipEvent) (string, string, string) {
	if len(batch) == 0 {
		return "", "", ""
	}

	channelGroups := groupManagedFlipsByChannel(batch)
	var actionLabel, notifyType string
	switch batch[0].action {
	case "banned":
		actionLabel = "封禁"
		notifyType = "managed_banned"
	case "recovered":
		actionLabel = "恢复"
		notifyType = "managed_recovered"
	default:
		return "", "", ""
	}

	subject := fmt.Sprintf("托管策略：批量%s %d 个渠道的 %d 个模型", actionLabel, len(channelGroups), len(batch))
	var content strings.Builder
	content.WriteString(fmt.Sprintf("托管策略本轮%s了 %d 个渠道的 %d 个模型，原因：%s", actionLabel, len(channelGroups), len(batch), batch[0].reason))
	for _, channelGroup := range channelGroups {
		models := make([]string, 0, len(channelGroup.events))
		for _, event := range channelGroup.events {
			models = append(models, event.pair.model)
		}
		content.WriteString(fmt.Sprintf("\n- 渠道「%s」（#%d）：%s", channelGroup.channelNm, channelGroup.channelID, strings.Join(models, "、")))
	}
	return notifyType, subject, content.String()
}

// notifyManagedFlipBatchDingTalk sends one action batch when the DingTalk
// integration is enabled. The network call runs asynchronously so a slow
// endpoint never stalls the policy sweep.
func notifyManagedFlipBatchDingTalk(batch []managedFlipEvent) {
	setting := operation_setting.GetManagedPolicySetting()
	if !setting.DingTalkEnabled || strings.TrimSpace(setting.DingTalkWebhookURL) == "" {
		return
	}
	title, markdown := buildManagedDingTalkCard(batch)
	if title == "" {
		return
	}
	webhook := setting.DingTalkWebhookURL
	secret := setting.DingTalkSecret
	action := batch[0].action
	channelCount := len(groupManagedFlipsByChannel(batch))
	modelCount := len(batch)
	go func() {
		// No jump button: the card is intentionally self-contained.
		if err := service.SendDingTalkActionCard(webhook, secret, title, markdown, ""); err != nil {
			common.SysError(fmt.Sprintf("managed policy: dingtalk notify failed action=%s channels=%d models=%d: %v", action, channelCount, modelCount, err))
		}
	}()
}

// buildManagedDingTalkCard composes one action card for every affected channel
// and model in a policy sweep. Channels are rendered as sections, models as
// detail blocks, and the recommendation section is appended only once.
func buildManagedDingTalkCard(batch []managedFlipEvent) (string, string) {
	if len(batch) == 0 {
		return "", ""
	}
	now := common.GetTimestamp()
	first := batch[0]
	action := first.action
	channelGroups := groupManagedFlipsByChannel(batch)
	batchSummary := fmt.Sprintf("%d个渠道 / %d个模型", len(channelGroups), len(batch))

	switch action {
	case "banned":
		title := fmt.Sprintf("🔴 托管渠道批量封禁 · %s", batchSummary)
		var b strings.Builder
		b.WriteString("## 🔴 托管渠道批量封禁\n\n")
		b.WriteString(fmt.Sprintf("**本轮影响**：%s\n\n", batchSummary))
		for _, channelGroup := range channelGroups {
			channelName := fmt.Sprintf("<font color=\"#1677ff\">**%s**</font>", channelGroup.channelNm)
			b.WriteString(fmt.Sprintf("### 渠道 %s（#%d）\n\n", channelName, channelGroup.channelID))
			for _, event := range channelGroup.events {
				modelName := fmt.Sprintf("<font color=\"#f5222d\">**%s**</font>", event.pair.model)
				b.WriteString(fmt.Sprintf("**🔻 %s**\n\n", modelName))
				if event.state != nil && event.state.LastRecoverAt > 0 {
					b.WriteString(fmt.Sprintf("- **距上次恢复**：%s\n", humanizeManagedDuration(now-event.state.LastRecoverAt)))
				} else {
					b.WriteString("- **距上次恢复**：暂无记录\n")
				}
				errMsg := "无"
				if event.latest != nil && strings.TrimSpace(event.latest.ErrorMessage) != "" {
					errMsg = truncateManagedText(strings.TrimSpace(event.latest.ErrorMessage), 300)
				}
				b.WriteString(fmt.Sprintf("- **最后错误**：%s\n\n", errMsg))
			}
		}
		appendRecommendationSection(&b)
		return title, b.String()
	case "recovered":
		title := fmt.Sprintf("🟢 托管渠道批量恢复 · %s", batchSummary)
		window := operation_setting.GetManagedPolicySetting().SpeedWindow
		var b strings.Builder
		b.WriteString("## 🟢 托管渠道批量恢复\n\n")
		b.WriteString(fmt.Sprintf("**本轮影响**：%s\n\n", batchSummary))
		for _, channelGroup := range channelGroups {
			channelName := fmt.Sprintf("<font color=\"#1677ff\">**%s**</font>", channelGroup.channelNm)
			b.WriteString(fmt.Sprintf("### 渠道 %s（#%d）\n\n", channelName, channelGroup.channelID))
			for _, event := range channelGroup.events {
				modelName := fmt.Sprintf("<font color=\"#52c41a\">**%s**</font>", event.pair.model)
				b.WriteString(fmt.Sprintf("**🔺 %s**\n\n", modelName))
				if event.state != nil && event.state.LastBanAt > 0 {
					b.WriteString(fmt.Sprintf("- **距上次封禁**：%s\n", humanizeManagedDuration(now-event.state.LastBanAt)))
				} else {
					b.WriteString("- **距上次封禁**：暂无记录\n")
				}
				ttftMean, ttftCount, err := model.GetRecentTtftMean(event.pair.channelID, event.pair.model, window)
				if err == nil && ttftCount > 0 {
					b.WriteString(fmt.Sprintf("- **平均首字**：%s（近 %d 次）\n", formatManagedMs(ttftMean), ttftCount))
				} else {
					b.WriteString("- **平均首字**：暂无数据\n")
				}
				latencyMean, latencyCount, err := model.GetRecentLatencyMean(event.pair.channelID, event.pair.model, window)
				if err == nil && latencyCount > 0 {
					b.WriteString(fmt.Sprintf("- **平均延迟**：%s（近 %d 次）\n\n", formatManagedMs(latencyMean), latencyCount))
				} else {
					b.WriteString("- **平均延迟**：暂无数据\n\n")
				}
			}
		}
		appendRecommendationSection(&b)
		return title, b.String()
	default:
		return "", ""
	}
}

// humanizeManagedDuration renders a second count as a compact zh duration, e.g.
// "3 小时 12 分钟". Non-positive input becomes "刚刚".
func humanizeManagedDuration(seconds int64) string {
	if seconds <= 0 {
		return "刚刚"
	}
	days := seconds / 86400
	hours := (seconds % 86400) / 3600
	minutes := (seconds % 3600) / 60
	secs := seconds % 60
	parts := make([]string, 0, 2)
	switch {
	case days > 0:
		parts = append(parts, fmt.Sprintf("%d 天", days))
		if hours > 0 {
			parts = append(parts, fmt.Sprintf("%d 小时", hours))
		}
	case hours > 0:
		parts = append(parts, fmt.Sprintf("%d 小时", hours))
		if minutes > 0 {
			parts = append(parts, fmt.Sprintf("%d 分钟", minutes))
		}
	case minutes > 0:
		parts = append(parts, fmt.Sprintf("%d 分钟", minutes))
		if secs > 0 {
			parts = append(parts, fmt.Sprintf("%d 秒", secs))
		}
	default:
		parts = append(parts, fmt.Sprintf("%d 秒", secs))
	}
	return strings.Join(parts, " ")
}

// formatManagedMs renders a millisecond mean like the status card: sub-second in
// ms, one second or more in seconds with one decimal.
func formatManagedMs(ms float64) string {
	if ms >= 1000 {
		return fmt.Sprintf("%.1fs", ms/1000)
	}
	return fmt.Sprintf("%dms", int64(ms+0.5))
}

// truncateManagedText clamps text to at most `max` runes, appending an ellipsis
// when it had to cut, so a huge upstream error body never bloats the card.
func truncateManagedText(text string, max int) string {
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	return string(runes[:max]) + "…"
}

// appendRecommendationSection appends the "推荐使用模型" model list to a ban/recover
// or curfew-end card. The list is model-facing only — model name, the recommending
// channel's latest probe speed (首字 time-to-first-token / 延迟 total latency), and
// the operator blurb — never the channel behind it, as requested. It is best-effort
// on the lookup: an error simply omits the section so a recommendation hiccup never
// blocks the alert. When the list is empty (no positive-weight recommendation, or
// every recommended model is currently down) the title is still shown with a
// "暂无可用模型" placeholder so the reader always sees the section.
//
// Layout: each model is one line — a gradient-colored, bold model name followed by
// its speed in parentheses (首字/延迟, each colored by tier) — with an optional
// blurb quoted underneath. DingTalk markdown has no CSS gradients, so the name
// gradient is faked by coloring each rune with an interpolated color.
func appendRecommendationSection(b *strings.Builder) {
	list, err := model.BuildRecommendationList()
	if err != nil {
		common.SysError("managed policy: build recommendation list failed: " + err.Error())
		return
	}
	b.WriteString("\n---\n\n### 🌟 推荐使用模型\n\n")
	if len(list) == 0 {
		b.WriteString("暂无可用模型，请等待恢复喵！\n")
		return
	}
	for _, item := range list {
		b.WriteString(fmt.Sprintf("%s （首字 %s · 延迟 %s）\n\n",
			gradientModelName(item.Model),
			formatRecommendationSpeed(item.TtftMs), formatRecommendationSpeed(item.LatencyMs)))
		if blurb := strings.TrimSpace(item.Blurb); blurb != "" {
			b.WriteString(fmt.Sprintf("> %s\n\n", blurb))
		}
	}
}

// gradientModelName renders a bold model name with a per-rune color gradient
// (indigo → violet → pink), faking a CSS gradient DingTalk markdown cannot do.
// Each rune is wrapped in its own <font color> so the name reads as a smooth
// sweep; a single-rune name just takes the start color.
func gradientModelName(name string) string {
	runes := []rune(name)
	if len(runes) == 0 {
		return ""
	}
	// Gradient endpoints: indigo -> violet -> pink.
	start := [3]int{0x4f, 0x46, 0xe5} // #4f46e5
	end := [3]int{0xec, 0x48, 0x99}   // #ec4899
	var b strings.Builder
	b.WriteString("**")
	for i, r := range runes {
		t := 0.0
		if len(runes) > 1 {
			t = float64(i) / float64(len(runes)-1)
		}
		red := start[0] + int(float64(end[0]-start[0])*t+0.5)
		green := start[1] + int(float64(end[1]-start[1])*t+0.5)
		blue := start[2] + int(float64(end[2]-start[2])*t+0.5)
		b.WriteString(fmt.Sprintf("<font color=\"#%02x%02x%02x\">%c</font>", red, green, blue, r))
	}
	b.WriteString("**")
	return b.String()
}

// formatRecommendationSpeed renders a probe millisecond value colored by speed
// tier (green fast, yellow slow, red very slow), falling back to a plain "--" when
// the latest probe recorded no usable value (0), so a never-probed model still
// shows a tidy placeholder.
func formatRecommendationSpeed(ms int64) string {
	if ms <= 0 {
		return "--"
	}
	return fmt.Sprintf("<font color=\"%s\">%s</font>", recommendationSpeedColor(ms), formatManagedMs(float64(ms)))
}

// recommendationSpeedColor maps a probe millisecond value to a DingTalk font
// color: green for a fast response, yellow for a slow one, red for a very slow
// one. Thresholds are shared by both 首字 and 延迟 since either being slow is worth
// flagging to the reader.
func recommendationSpeedColor(ms int64) string {
	switch {
	case ms < 2000:
		return "#52c41a" // green: fast
	case ms < 5000:
		return "#faad14" // yellow: slow
	default:
		return "#f5222d" // red: very slow
	}
}
