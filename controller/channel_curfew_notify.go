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
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// channelCurfewNotifyHandler pushes a single DingTalk card at each curfew
// boundary: 晚安 when the quiet window opens and 早安 when it closes.
// It runs as a separate scheduled task rather than living
// inside the monitor sweep because the sweep is entirely skipped during curfew —
// so nothing inside it could ever observe the "curfew ended" edge. Keying off a
// persisted phase (see model.GetChannelCurfewPhase) lets this fire exactly once
// per boundary, survive restarts, and dedup across masters via the task lease.
type channelCurfewNotifyHandler struct{}

func (channelCurfewNotifyHandler) Type() string { return model.SystemTaskTypeCurfewNotify }

// currentCurfewPhase folds the two master switches and the clock into a single
// phase. Only the global window drives these cards. Channel overrides can
// pause or resume their own periodic probes at different times.
func currentCurfewPhase() string {
	if operation_setting.IsChannelMonitorEnabled() && operation_setting.IsChannelMonitorCurfewActive(time.Now()) {
		return model.CurfewPhaseActive
	}
	return model.CurfewPhaseInactive
}

// Enabled folds the "is a curfew boundary pending?" check into enablement so the
// scheduler only creates a row at the two daily transitions (and once on first
// startup to seed the phase), never one row per tick. A DB read error is treated
// as "not pending" so a transient failure can't spam boundary cards.
func (channelCurfewNotifyHandler) Enabled() bool {
	persisted, err := model.GetChannelCurfewPhase()
	if err != nil {
		common.SysError("channel curfew notify: read phase failed: " + err.Error())
		return false
	}
	return persisted != currentCurfewPhase()
}

// Interval matches the monitor scheduler tick: it is the resolution at which a
// crossed boundary is noticed, which is far finer than the once-per-boundary
// cadence Enabled() actually gates row creation to.
func (channelCurfewNotifyHandler) Interval() time.Duration { return 15 * time.Second }

func (channelCurfewNotifyHandler) NewPayload() any { return nil }

func (channelCurfewNotifyHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	persisted, err := model.GetChannelCurfewPhase()
	if err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	current := currentCurfewPhase()
	if persisted == current {
		// Another node already handled this boundary between scheduling and now;
		// nothing to do.
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, nil, nil)
		return
	}
	// Persist the new phase first so the boundary is recorded even if the card
	// send fails: notifications are best-effort here (as everywhere in this
	// codebase), and a rare missed card is far better than a double send on retry.
	if err := model.SetChannelCurfewPhase(current); err != nil {
		finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusFailed, nil, err)
		return
	}
	// An empty persisted phase means this is the first observation ever (fresh
	// install / just-upgraded install): record the phase silently so we never emit
	// a boundary card for a transition whose start we never saw.
	if persisted != "" {
		notifyCurfewBoundaryDingTalk(current)
	}
	finishSystemTaskHandler(task, runnerID, model.SystemTaskStatusSucceeded, nil, nil)
}

// notifyCurfewBoundaryDingTalk sends the 晚安/早安 card for a just-crossed curfew
// boundary. It reuses the managed policy's DingTalk configuration (one place for
// operators to configure the robot) and is best-effort: absent config is a no-op
// and any transport error is swallowed into the log, mirroring every other
// DingTalk path. `newPhase` is the phase just entered — active = curfew started,
// inactive = curfew ended.
func notifyCurfewBoundaryDingTalk(newPhase string) {
	setting := operation_setting.GetManagedPolicySetting()
	if setting == nil || !setting.DingTalkEnabled || strings.TrimSpace(setting.DingTalkWebhookURL) == "" {
		return
	}
	title, markdown := buildCurfewDingTalkCard(newPhase)
	webhook := setting.DingTalkWebhookURL
	secret := setting.DingTalkSecret
	if err := service.SendDingTalkActionCard(webhook, secret, title, markdown, ""); err != nil {
		common.SysError(fmt.Sprintf("channel curfew notify: dingtalk send failed phase=%s: %v", newPhase, err))
	}
}

// buildCurfewDingTalkCard composes the title/markdown for a curfew boundary card.
func buildCurfewDingTalkCard(newPhase string) (string, string) {
	if newPhase == model.CurfewPhaseActive {
		const title = "🌙 晚安，小灵要休息啦！"
		return title, "## " + title + "\n\n夜间宵禁模式已开启，小灵要去睡觉啦 💤\n\n继承全局宵禁的渠道定时监控已暂停，你也早点休息哦！\n"
	}
	const title = "☀️ 早安，小灵已上线！"
	return title, "## " + title + "\n\n早安，又是元气满满的一天 ☀️\n\n继承全局宵禁的渠道模型监控已开启，请尽情创作喵！🐾\n"
}
