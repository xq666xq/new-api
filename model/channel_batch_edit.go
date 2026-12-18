package model

import (
	"crypto/hmac"
	"maps"
	"math"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// Omitted operations always keep the channel's own value. In particular, the
// client never has to round-trip the full setting or a channel credential.
type ChannelBatchEdit struct {
	Channels []ChannelRowEdit `json:"channels,omitempty"`
	// Keep the original uniform-edit contract for existing clients.
	ChannelEdits
	IDs      []int  `json:"ids"`
	Preview  bool   `json:"preview"`
	Revision string `json:"revision"`
}

type ChannelRowEdit struct {
	ID      int    `json:"id"`
	Version string `json:"version"`
	ChannelEdits
}

type ChannelEdits struct {
	Name             *string             `json:"name"`
	Tag              *string             `json:"tag"`
	Type             *int                `json:"type"`
	Key              *ChannelKeyEdit     `json:"key"`
	Models           *ChannelListEdit    `json:"models"`
	Groups           *ChannelListEdit    `json:"groups"`
	Mapping          *ChannelObjectEdit  `json:"model_mapping"`
	Parameters       *ChannelObjectEdit  `json:"param_override"`
	Headers          *ChannelObjectEdit  `json:"header_override"`
	BodyPass         *bool               `json:"pass_through_body_enabled"`
	HeaderPass       *bool               `json:"pass_through_headers"`
	FieldPassthrough *map[string]*bool   `json:"field_passthrough,omitempty"`
	Proxy            *ChannelProxyEdit   `json:"proxy"`
	Priority         *int64              `json:"priority"`
	Weight           *uint               `json:"weight"`
	AutoBan          *bool               `json:"auto_ban"`
	Monitor          *ChannelMonitorEdit `json:"monitor,omitempty"`
}

// Only editable settings cross the batch API. Scheduling state, queued probes,
// timestamps and the target channel ID are always owned by the server.
type ChannelMonitorEdit struct {
	ManagedPolicy   *ChannelPolicy          `json:"managed_policy,omitempty"`
	Version         string                  `json:"version"`
	Enabled         *bool                   `json:"enabled,omitempty"`
	Managed         *bool                   `json:"managed,omitempty"`
	MonitorMode     *string                 `json:"monitor_mode,omitempty"`
	IntervalSeconds *int                    `json:"interval_seconds,omitempty"`
	JitterSeconds   *int                    `json:"jitter_seconds,omitempty"`
	MonitoredModels *[]string               `json:"monitored_models,omitempty"`
	EndpointType    *string                 `json:"endpoint_type,omitempty"`
	Stream          *bool                   `json:"stream,omitempty"`
	TemplateId      *int                    `json:"template_id,omitempty"`
	Headers         *[]ChannelMonitorHeader `json:"headers,omitempty"`
	BodyMode        *string                 `json:"body_mode,omitempty"`
	BodyJson        *string                 `json:"body_json,omitempty"`
	Remark          *string                 `json:"remark,omitempty"`
}

func (cfg *ChannelMonitorConfig) editSnapshot() *ChannelMonitorEdit {
	if cfg == nil || cfg.DeletedAt.Valid {
		return nil
	}
	models, headers := cfg.GetMonitoredModels(), cfg.GetHeaders()
	snapshot := &ChannelMonitorEdit{
		ManagedPolicy: cfg.PolicySnapshot(),
		Enabled:       &cfg.Enabled, Managed: &cfg.Managed, MonitorMode: &cfg.MonitorMode,
		IntervalSeconds: &cfg.IntervalSeconds, JitterSeconds: &cfg.JitterSeconds, MonitoredModels: &models,
		EndpointType: &cfg.EndpointType, Stream: &cfg.Stream, TemplateId: &cfg.TemplateId,
		Headers: &headers, BodyMode: &cfg.BodyMode, BodyJson: &cfg.BodyJson, Remark: &cfg.Remark,
	}
	data, _ := common.Marshal([]any{cfg.ChannelId, cfg.Id, cfg.TemplateName, cfg.PolicyData, snapshot})
	snapshot.Version = common.GenerateHMAC("channel-monitor-editor-v1:" + string(data))
	return snapshot
}

func batchMonitorConfigs(tx *gorm.DB, ids []int, lock bool) (map[int]*ChannelMonitorConfig, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	query := tx.Where("channel_id IN ?", ids).Order("channel_id")
	if lock {
		query = lockForUpdate(query.Unscoped())
	}
	var configs []*ChannelMonitorConfig
	if err := query.Find(&configs).Error; err != nil {
		return nil, err
	}
	byChannel := make(map[int]*ChannelMonitorConfig, len(configs))
	for _, cfg := range configs {
		if !cfg.DeletedAt.Valid || byChannel[cfg.ChannelId] == nil {
			byChannel[cfg.ChannelId] = cfg
		}
	}
	return byChannel, nil
}

func (edit ChannelMonitorEdit) plan(tx *gorm.DB, ch *Channel, existing *ChannelMonitorConfig, validate func(*ChannelMonitorConfig, []string) error) (*ChannelMonitorConfig, error) {
	var version string
	cfg := ChannelMonitorConfig{
		ChannelId: ch.Id, Managed: true, MonitorMode: ChannelMonitorModeDefault, Stream: true,
		EndpointType: "auto", BodyMode: MonitorBodyModeDefault,
		IntervalSeconds: ChannelMonitorDefaultIntervalSeconds,
		JitterSeconds:   ChannelMonitorDefaultJitterSeconds,
	}
	if current := existing.editSnapshot(); current != nil {
		version = current.Version
		cfg = *existing
	}
	if !hmac.Equal([]byte(version), []byte(edit.Version)) {
		return nil, common.NewMessage("Channel settings changed. Reload the editor.")
	}
	if edit == (ChannelMonitorEdit{Version: version}) {
		return nil, common.NewMessage("No changes made")
	}
	if edit.Enabled != nil {
		cfg.Enabled = *edit.Enabled
	}
	if edit.Managed != nil {
		cfg.Managed = *edit.Managed
	}
	if edit.ManagedPolicy != nil {
		if err := cfg.setManagedPolicy(*edit.ManagedPolicy); err != nil {
			return nil, err
		}
	}
	if edit.MonitorMode != nil {
		cfg.MonitorMode = *edit.MonitorMode
	}
	if edit.IntervalSeconds != nil {
		cfg.IntervalSeconds = *edit.IntervalSeconds
	}
	if edit.JitterSeconds != nil {
		cfg.JitterSeconds = *edit.JitterSeconds
	}
	if edit.MonitoredModels != nil {
		if err := cfg.SetMonitoredModels(*edit.MonitoredModels); err != nil {
			return nil, err
		}
	}
	if edit.EndpointType != nil {
		cfg.EndpointType = *edit.EndpointType
	}
	if edit.Stream != nil {
		cfg.Stream = *edit.Stream
	}
	if edit.Headers != nil {
		if err := cfg.SetHeaders(*edit.Headers); err != nil {
			return nil, err
		}
	}
	if edit.BodyMode != nil {
		cfg.BodyMode = *edit.BodyMode
	}
	if edit.BodyJson != nil {
		cfg.BodyJson = *edit.BodyJson
	}
	if edit.Remark != nil {
		cfg.Remark = strings.TrimSpace(*edit.Remark)
	}
	if edit.TemplateId != nil {
		cfg.TemplateId, cfg.TemplateName = *edit.TemplateId, ""
		if cfg.TemplateId < 0 {
			return nil, common.NewMessage("Invalid parameters")
		}
		if cfg.TemplateId > 0 {
			var tpl MonitorTemplate
			if err := tx.Select("id", "name").First(&tpl, cfg.TemplateId).Error; err != nil {
				return nil, common.NewMessage("Invalid parameters")
			}
			cfg.TemplateName = tpl.Name
		}
	}
	if err := validate(&cfg, ch.GetModels()); err != nil {
		return nil, err
	}
	if cfg.editSnapshot().Version == version {
		return nil, nil
	}
	return &cfg, nil
}

type ChannelKeyEdit struct {
	Mode  string `json:"mode"`
	Value string `json:"value"`
}

type ChannelListEdit struct {
	Mode   string   `json:"mode"`
	Values []string `json:"values"`
}

type ChannelObjectEdit struct {
	Mode  string `json:"mode"`
	Value string `json:"value"`
}

type ChannelProxyEdit struct {
	Mode string `json:"mode"`
	ID   int    `json:"id"`
	URL  string `json:"url"`
}

type ChannelEditChange struct {
	ID     int      `json:"id"`
	Name   string   `json:"name,omitempty"`
	Fields []string `json:"fields"`
}

type ChannelEditResult struct {
	InvalidID       int                 `json:"-"`
	Changes         []ChannelEditChange `json:"changes"`
	Revision        string              `json:"revision"`
	PreviousProxies []string            `json:"-"`
	PreviousPoolIDs []int               `json:"-"`
}

func (edit ChannelEdits) Sensitive() bool {
	return edit.Monitor != nil || edit.Key != nil || edit.Type != nil || edit.BodyPass != nil || edit.HeaderPass != nil || edit.FieldPassthrough != nil || edit.Proxy != nil || edit.Headers != nil || edit.Parameters != nil
}

func (op ChannelListEdit) apply(current string, groups bool) (string, error) {
	if !slices.Contains([]string{"append", "remove", "replace"}, op.Mode) || len(op.Values) == 0 {
		return "", common.NewMessage("Invalid parameters")
	}
	requested := make(map[string]bool, len(op.Values))
	entries := make([]string, 0, len(op.Values))
	for _, value := range op.Values {
		value = strings.TrimSpace(value)
		if value == "" || strings.ContainsAny(value, ",\r\n\x00") || utf8.RuneCountInString(value) > 255 {
			return "", common.NewMessage("Invalid parameters")
		}
		if !requested[value] {
			entries = append(entries, value)
		}
		requested[value] = true
	}
	if op.Mode != "replace" {
		existing := make(map[string]bool)
		result := []string{}
		changed := false
		for value := range strings.SplitSeq(current, ",") {
			value = strings.TrimSpace(value)
			if op.Mode == "remove" && requested[value] {
				changed = true
				continue
			}
			if value == "" || existing[value] {
				continue
			}
			existing[value] = true
			result = append(result, value)
		}
		if op.Mode == "append" {
			for _, value := range entries {
				if !existing[value] {
					changed = true
					result = append(result, value)
				}
			}
		}
		if !changed && len(result) != 0 {
			return current, nil
		}
		entries = result
	}
	next := strings.Join(entries, ",")
	if next == "" && groups {
		return "", common.NewMessage("Group is required")
	}
	if next == "" {
		return "", common.NewMessage("Models are required")
	}
	if groups && utf8.RuneCountInString(next) > 64 {
		return "", common.NewMessage("Channel groups cannot exceed 64 characters.")
	}
	return next, nil
}

// Keep nested values as raw JSON, including integers beyond JS precision.
func channelEditObject(raw *string) (map[string]common.RawMessage, error) {
	obj := map[string]common.RawMessage{}
	if raw != nil && strings.TrimSpace(*raw) != "" {
		if err := common.UnmarshalJsonStr(*raw, &obj); err != nil || obj == nil {
			return nil, common.NewMessage("Invalid JSON format")
		}
	}
	return obj, nil
}

// Merge operates on top-level keys. A replacement or clear can also repair a
// malformed old override. The explicit header switch is applied last.
func (op *ChannelObjectEdit) apply(current *string, field string, headerPass *bool, change *ChannelEditChange) (*string, error) {
	original, err := channelEditObject(current)
	if err != nil && (op == nil || op.Mode == "merge") {
		return nil, err
	}
	// The wildcard represents a separate switch in the UI, even though the
	// database stores it inside header_override. Keep it on replace and clear.
	var wildcard map[string]common.RawMessage
	if field == "header_override" {
		wildcard = make(map[string]common.RawMessage)
		for key, value := range original {
			if strings.TrimSpace(key) == "*" {
				wildcard[key] = value
				delete(original, key)
			}
		}
	}
	next := maps.Clone(original)
	if op != nil {
		switch op.Mode {
		case "clear":
			if op.Value != "" {
				return nil, common.NewMessage("Invalid parameters")
			}
			next = map[string]common.RawMessage{}
		case "merge", "replace":
			patch, err := channelEditObject(&op.Value)
			if err != nil || len(patch) == 0 {
				return nil, common.NewMessage("Invalid JSON format")
			}
			if op.Mode == "replace" {
				next = patch
			} else {
				maps.Copy(next, patch)
			}
		default:
			return nil, common.NewMessage("Invalid parameters")
		}
	}
	if field == "model_mapping" {
		for from, raw := range next {
			var to string
			if strings.TrimSpace(from) == "" || common.Unmarshal(raw, &to) != nil || strings.TrimSpace(to) == "" {
				return nil, common.NewMessage("Invalid model mapping format")
			}
		}
	}
	if field == "header_override" {
		for key := range next {
			if strings.TrimSpace(key) == "*" {
				delete(next, key)
				if headerPass == nil {
					headerPass = common.GetPointer(true)
				}
			}
		}
	}
	objectChanged := err != nil || !maps.EqualFunc(original, next, slices.Equal[common.RawMessage])
	switchChanged := headerPass != nil && *headerPass != (len(wildcard) != 0)
	if !objectChanged && !switchChanged {
		return nil, nil
	}
	if objectChanged {
		change.Fields = append(change.Fields, field)
	}
	if switchChanged {
		change.Fields = append(change.Fields, "pass_through_headers")
		if *headerPass {
			next["*"] = common.RawMessage("true")
		}
	} else {
		maps.Copy(next, wildcard)
	}
	if len(next) == 0 {
		return common.GetPointer(""), nil
	}
	encoded, err := common.Marshal(next)
	if err != nil {
		return nil, err
	}
	return common.GetPointer(string(encoded)), nil
}

// Match the channel editor. Task-only plugins have no relay routes.
func (ch *Channel) supportsFieldPassthrough() bool {
	switch ch.Type {
	case constant.ChannelTypeOpenAI, constant.ChannelTypeCodex, constant.ChannelTypeAnthropic,
		constant.ChannelTypeNewAPI, constant.ChannelTypeAdvancedCustom, constant.ChannelTypeSub2API,
		constant.ChannelTypeVLLM, constant.ChannelTypeSGLang:
		return true
	case constant.ChannelTypeTaskPlugin:
		var setting dto.ChannelSettings
		if ch.Setting == nil || common.UnmarshalJsonStr(*ch.Setting, &setting) != nil {
			return false
		}
		plugin, ok := jsplugin.DefaultRegistry.Get(setting.TaskPluginKey)
		return ok && plugin.Meta.HasProviderPart()
	}
	return false
}

// This is the entire settings allowlist for the batch editor. Retain dormant
// flags when switching types, but only accept edits for the resulting type.
func channelPassthroughFlags(settings map[string]common.RawMessage) map[string]bool {
	flags := make(map[string]bool, 7)
	for _, key := range []string{"allow_service_tier", "disable_store", "allow_safety_identifier", "allow_include_obfuscation", "allow_inference_geo", "allow_speed", "claude_beta_query"} {
		flags[key] = string(settings[key]) == "true"
	}
	return flags
}

func (ch *Channel) editFieldPassthrough(patch map[string]*bool, change *ChannelEditChange) error {
	if len(patch) == 0 || !ch.supportsFieldPassthrough() {
		return common.NewMessage("Invalid parameters")
	}
	settings, err := channelEditObject(&ch.OtherSettings)
	if err != nil {
		return err
	}
	allowed := channelPassthroughFlags(settings)
	if ch.Type == constant.ChannelTypeAnthropic {
		delete(allowed, "disable_store")
		delete(allowed, "allow_safety_identifier")
		delete(allowed, "allow_include_obfuscation")
	} else {
		delete(allowed, "claude_beta_query")
	}
	if ch.Type == constant.ChannelTypeOpenAI || ch.Type == constant.ChannelTypeCodex {
		delete(allowed, "allow_speed")
	}
	for _, key := range slices.Sorted(maps.Keys(patch)) {
		current, ok := allowed[key]
		value := patch[key]
		if !ok || value == nil {
			return common.NewMessage("Invalid parameters")
		}
		if current == *value {
			continue
		}
		settings[key], err = common.Marshal(*value)
		if err != nil {
			return err
		}
		change.Fields = append(change.Fields, key)
	}
	encoded, err := common.Marshal(settings)
	if err != nil {
		return err
	}
	ch.OtherSettings = string(encoded)
	return nil
}

// Build a column allowlist for one row, using the same path for preview and write.
func (edit ChannelEdits) plan(ch *Channel, result *ChannelEditResult, change *ChannelEditChange) (map[string]any, error) {
	changes := make(map[string]any)
	for _, field := range []struct {
		name     string
		value    *string
		original string
	}{
		{"name", edit.Name, ch.Name}, {"tag", edit.Tag, ch.GetTag()},
	} {
		if field.value == nil {
			continue
		}
		value := strings.TrimSpace(*field.value)
		if value == field.original {
			continue
		}
		if (field.name == "name" && value == "") || strings.ContainsAny(value, "\r\n\x00") || utf8.RuneCountInString(value) > 191 {
			return nil, common.NewMessage("Invalid parameters")
		}
		changes[field.name] = value
		if field.name == "tag" {
			ch.Tag = &value
			if value == "" {
				ch.Tag = nil
				changes["tag"] = nil
			}
		}
		change.Fields = append(change.Fields, field.name)
	}
	if edit.Priority != nil && (*edit.Priority < -maxSortablePriority || *edit.Priority > maxSortablePriority) {
		return nil, common.NewMessage("Channel priority is outside the sortable range")
	}
	if edit.Weight != nil && *edit.Weight > math.MaxInt32 {
		return nil, common.NewMessage("Please enter a valid number")
	}
	if edit.Models != nil {
		value, err := edit.Models.apply(ch.Models, false)
		if err != nil {
			return nil, err
		}
		if value != ch.Models {
			change.Fields = append(change.Fields, "models")
			changes["models"] = value
			ch.Models = value
		}
	}
	if edit.Groups != nil {
		value, err := edit.Groups.apply(ch.Group, true)
		if err != nil {
			return nil, err
		}
		if value != ch.Group {
			change.Fields = append(change.Fields, "groups")
			changes["group"] = value
			ch.Group = value
		}
	}
	if edit.Priority != nil && *edit.Priority != ch.GetPriority() {
		change.Fields = append(change.Fields, "priority")
		changes["priority"] = *edit.Priority
		ch.Priority = edit.Priority
	}
	if edit.Weight != nil && *edit.Weight != uint(ch.GetWeight()) {
		change.Fields = append(change.Fields, "weight")
		changes["weight"] = *edit.Weight
		ch.Weight = edit.Weight
	}
	if edit.AutoBan != nil && *edit.AutoBan != ch.GetAutoBan() {
		value := 0
		if *edit.AutoBan {
			value = 1
		}
		change.Fields = append(change.Fields, "auto_ban")
		changes["auto_ban"] = value
	}
	for _, field := range []struct {
		name       string
		op         *ChannelObjectEdit
		value      *string
		headerPass *bool
	}{
		{"model_mapping", edit.Mapping, ch.ModelMapping, nil},
		{"param_override", edit.Parameters, ch.ParamOverride, nil},
		{"header_override", edit.Headers, ch.HeaderOverride, edit.HeaderPass},
	} {
		if field.op == nil && field.headerPass == nil {
			continue
		}
		value, err := field.op.apply(field.value, field.name, field.headerPass, change)
		if err != nil {
			return nil, err
		}
		if value != nil {
			changes[field.name] = *value
		}
	}
	if ch.Type == constant.ChannelTypeTaskPlugin && (edit.BodyPass != nil || edit.HeaderPass != nil || slices.Contains(change.Fields, "pass_through_headers")) {
		return nil, common.NewMessage("Task plugin channels do not support passthrough switches.")
	}
	if edit.Proxy == nil && edit.BodyPass == nil {
		return changes, nil
	}
	settings, err := channelEditObject(ch.Setting)
	if err != nil {
		return nil, err
	}
	var previous struct {
		Proxy string `json:"proxy"`
		Body  bool   `json:"pass_through_body_enabled"`
	}
	if ch.Setting != nil && strings.TrimSpace(*ch.Setting) != "" && common.UnmarshalJsonStr(*ch.Setting, &previous) != nil {
		return nil, common.NewMessage("Invalid JSON format")
	}
	changed := false
	if edit.BodyPass != nil && *edit.BodyPass != previous.Body {
		change.Fields = append(change.Fields, "pass_through_body_enabled")
		settings["pass_through_body_enabled"], err = common.Marshal(*edit.BodyPass)
		if err != nil {
			return nil, err
		}
		changed = true
	}
	if proxy := edit.Proxy; proxy != nil && (proxy.ID != ch.GetProxyId() || proxy.URL != previous.Proxy) {
		change.Fields = append(change.Fields, "proxy")
		if ch.GetProxyId() > 0 {
			result.PreviousPoolIDs = append(result.PreviousPoolIDs, ch.GetProxyId())
		} else if previous.Proxy != "" {
			result.PreviousProxies = append(result.PreviousProxies, previous.Proxy)
		}
		if proxy.ID != ch.GetProxyId() {
			changes["proxy_id"] = proxy.ID
		}
		if proxy.URL != previous.Proxy {
			settings["proxy"], err = common.Marshal(proxy.URL)
			if err != nil {
				return nil, err
			}
			changed = true
		}
	}
	if changed {
		value, err := common.Marshal(settings)
		if err != nil {
			return nil, err
		}
		changes["setting"] = string(value)
		ch.Setting = common.GetPointer(string(value))
	}
	return changes, nil
}

// ChannelEditVersion deliberately excludes usage, health probes and key polling.
// Only the opaque version, never the stored key, is sent to the editor.
func (ch *Channel) ChannelEditVersion() string {
	data, _ := common.Marshal([]any{ch.Id, ch.Type, ch.Name, ch.Key, ch.BaseURL, ch.Other, ch.OtherSettings, ch.Models, ch.Group, ch.ModelMapping, ch.Tag, ch.Priority, ch.Weight, ch.AutoBan, ch.Setting, ch.HeaderOverride, ch.ParamOverride, ch.ProxyId, ch.ChannelInfo.IsMultiKey, ch.ChannelInfo.MultiKeyMode})
	return common.GenerateHMAC("channel-editor-v1:" + string(data))
}

func channelEditQuery(tx *gorm.DB, ids []int) *gorm.DB {
	return tx.Select("id", "type", "name", "status", "tag", "models", "group", "model_mapping", "priority", "weight", "auto_ban", "setting", "proxy_id", "param_override", "header_override", "key", "channel_info", "base_url", "other", "settings").Where("id IN ?", ids).Order("id")
}

// Explicit response allowlist: the original key and unrelated channel settings
// must never be serialized into the bulk editor, even for superusers.
type ChannelEditDetails struct {
	Id               int                 `json:"id"`
	Version          string              `json:"version"`
	Name             string              `json:"name"`
	Type             int                 `json:"type"`
	Tag              *string             `json:"tag"`
	Weight           *uint               `json:"weight"`
	Priority         *int64              `json:"priority"`
	AutoBan          *int                `json:"auto_ban"`
	Models           string              `json:"models"`
	Group            string              `json:"group"`
	ModelMapping     *string             `json:"model_mapping"`
	ProxyId          *int                `json:"proxy_id,omitempty"`
	ParamOverride    *string             `json:"param_override,omitempty"`
	HeaderOverride   *string             `json:"header_override,omitempty"`
	Setting          *string             `json:"setting,omitempty"`
	FieldPassthrough map[string]bool     `json:"field_passthrough,omitempty"`
	Monitor          *ChannelMonitorEdit `json:"monitor,omitempty"`
	HasKey           bool                `json:"has_key"`
	ChannelInfo      struct {
		IsMultiKey   bool `json:"is_multi_key"`
		MultiKeySize int  `json:"multi_key_size"`
	} `json:"channel_info"`
}

func GetChannelEditDetails(ids []int, sensitive bool) ([]ChannelEditDetails, error) {
	if len(ids) == 0 || len(ids) > 200 {
		return nil, common.NewMessage("Select between 1 and 200 channels.")
	}
	var channels []Channel
	if err := channelEditQuery(DB, ids).Find(&channels).Error; err != nil {
		return nil, err
	}
	if len(channels) != len(ids) {
		return nil, common.NewMessage("Channel does not exist")
	}
	var monitors map[int]*ChannelMonitorConfig
	if sensitive {
		var err error
		monitors, err = batchMonitorConfigs(DB, ids, false)
		if err != nil {
			return nil, err
		}
	}
	rows := make([]ChannelEditDetails, 0, len(ids))
	for i := range channels {
		ch := &channels[i]
		row := ChannelEditDetails{
			Id: ch.Id, Version: ch.ChannelEditVersion(), Name: ch.Name, Type: ch.Type,
			Tag: ch.Tag, Weight: ch.Weight, Priority: ch.Priority, AutoBan: ch.AutoBan,
			Models: ch.Models, Group: ch.Group, ModelMapping: ch.ModelMapping,
		}
		if sensitive {
			row.Monitor = monitors[ch.Id].editSnapshot()
			row.HasKey = ch.Key != ""
			row.ChannelInfo.IsMultiKey = ch.ChannelInfo.IsMultiKey
			row.ChannelInfo.MultiKeySize = ch.ChannelInfo.MultiKeySize
			row.ProxyId = ch.ProxyId
			row.ParamOverride = ch.ParamOverride
			row.HeaderOverride = ch.HeaderOverride
			if ch.Type != constant.ChannelTypeTaskPlugin || ch.supportsFieldPassthrough() {
				other, err := channelEditObject(&ch.OtherSettings)
				if err != nil {
					return nil, err
				}
				row.FieldPassthrough = channelPassthroughFlags(other)
			}
			var settings struct {
				Proxy string `json:"proxy"`
				Body  bool   `json:"pass_through_body_enabled"`
			}
			if ch.Setting != nil && *ch.Setting != "" {
				if err := common.UnmarshalJsonStr(*ch.Setting, &settings); err != nil {
					return nil, common.NewMessage("Invalid JSON format")
				}
				safe, err := common.Marshal(settings)
				if err != nil {
					return nil, err
				}
				row.Setting = common.GetPointer(string(safe))
			}
		}
		rows = append(rows, row)
	}
	return rows, nil
}

// Keep status and disable metadata attached to the same credential when keys
// are reordered. New keys never inherit a removed key's disabled state.
func (op ChannelKeyEdit) apply(ch *Channel) error {
	value := strings.TrimSpace(op.Value)
	multi := ch.ChannelInfo.IsMultiKey
	if value == "" || strings.ContainsRune(value, 0) || (op.Mode != "replace" && (op.Mode != "append" || !multi)) {
		return common.NewMessage("Invalid parameters")
	}
	if !multi {
		if strings.ContainsAny(value, "\r\n") && !strings.HasPrefix(value, "{") {
			return common.NewMessage("Invalid parameters")
		}
		ch.Key = value
		return nil
	}
	old := ch.GetKeys()
	indexes := make(map[string]int, len(old))
	for i, key := range old {
		indexes[strings.TrimSpace(key)] = i
	}
	keys := []string{}
	seen := map[string]bool{}
	if op.Mode == "append" {
		keys = append(keys, old...)
		for key := range indexes {
			seen[key] = true
		}
	}
	for _, line := range (&Channel{Key: value}).GetKeys() {
		key := strings.TrimSpace(line)
		if key != "" && !seen[key] {
			keys = append(keys, key)
			seen[key] = true
		}
	}
	if len(keys) == 0 {
		return common.NewMessage("Invalid parameters")
	}
	if slices.Equal(keys, old) {
		return nil
	}
	info := ChannelInfo{IsMultiKey: true, MultiKeySize: len(keys), MultiKeyMode: ch.ChannelInfo.MultiKeyMode, MultiKeyStatusList: map[int]int{}, MultiKeyDisabledReason: map[int]string{}, MultiKeyDisabledTime: map[int]int64{}}
	for i, key := range keys {
		idx, exists := indexes[strings.TrimSpace(key)]
		if !exists {
			continue
		}
		if v, ok := ch.ChannelInfo.MultiKeyStatusList[idx]; ok {
			info.MultiKeyStatusList[i] = v
		}
		if v, ok := ch.ChannelInfo.MultiKeyDisabledReason[idx]; ok {
			info.MultiKeyDisabledReason[i] = v
		}
		if v, ok := ch.ChannelInfo.MultiKeyDisabledTime[idx]; ok {
			info.MultiKeyDisabledTime[i] = v
		}
	}
	ch.Key = strings.Join(keys, "\n")
	ch.ChannelInfo = info
	return nil
}

// EditChannels checks the initial snapshots as well as the preview. The
// controller's provider validator is local only: no upstream calls under locks.
func EditChannels(edit ChannelBatchEdit, validateProvider func(ch *Channel, previousType int, previousKey string) error, validateMonitor func(*ChannelMonitorConfig, []string) error) (ChannelEditResult, error) {
	result := ChannelEditResult{Changes: []ChannelEditChange{}}
	rows := edit.Channels
	if rows == nil {
		if len(edit.IDs) > 200 || edit.Key != nil || edit.Type != nil || edit.Monitor != nil {
			return result, common.NewMessage("Invalid parameters")
		}
		slices.Sort(edit.IDs)
		for _, id := range slices.Compact(edit.IDs) {
			rows = append(rows, ChannelRowEdit{ID: id, ChannelEdits: edit.ChannelEdits})
		}
	} else if len(edit.IDs) != 0 || edit.ChannelEdits != (ChannelEdits{}) {
		return result, common.NewMessage("Invalid parameters")
	}
	if len(rows) == 0 || len(rows) > 200 {
		return result, common.NewMessage("Select between 1 and 200 channels.")
	}
	byID := make(map[int]ChannelRowEdit, len(rows))
	ids := make([]int, 0, len(rows))
	var poolIDs []int
	for _, row := range rows {
		if row.ID <= 0 || byID[row.ID].ID != 0 {
			return result, common.NewMessage("Invalid channel ID")
		}
		if row.ChannelEdits == (ChannelEdits{}) {
			return result, common.NewMessage("No changes made")
		}
		if proxy := row.Proxy; proxy != nil {
			proxy.URL = strings.TrimSpace(proxy.URL)
			switch {
			case proxy.Mode == "clear" && proxy.ID == 0 && proxy.URL == "":
			case proxy.Mode == "set" && proxy.ID == 0 && proxy.URL != "":
				if _, err := common.ParseProxyURLStrict(proxy.URL); err != nil {
					return result, common.NewMessage("Proxy address must use HTTP, HTTPS, SOCKS5, or SOCKS5H and include a valid host")
				}
			case proxy.Mode == "set" && proxy.ID > 0 && proxy.URL == "":
				poolIDs = append(poolIDs, proxy.ID)
			default:
				return result, common.NewMessage("Invalid parameters")
			}
		}
		byID[row.ID] = row
		ids = append(ids, row.ID)
	}
	slices.Sort(ids)
	slices.Sort(poolIDs)
	poolIDs = slices.Compact(poolIDs)
	if !edit.Preview {
		// Match the polling and refresh lock order. SQLite has no row locks.
		for _, id := range ids {
			if byID[id].Key == nil && byID[id].Type == nil {
				continue
			}
			lock := GetChannelPollingLock(id)
			lock.Lock()
			defer lock.Unlock()
		}
		if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
			for _, id := range ids {
				if byID[id].Key == nil && byID[id].Type == nil {
					continue
				}
				lock := sqliteChannelKeyLock(id)
				lock.Lock()
				defer lock.Unlock()
			}
		}
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		var pools []ProxyPool
		if len(poolIDs) > 0 {
			q := tx.Select("id", "url", "name").Where("id IN ?", poolIDs).Order("id")
			if !edit.Preview {
				q = lockForUpdate(q)
			}
			if err := q.Find(&pools).Error; err != nil {
				return err
			}
			if len(pools) != len(poolIDs) {
				return common.NewMessage("The selected proxy no longer exists.")
			}
		}
		var channels []Channel
		query := channelEditQuery(tx, ids)
		if !edit.Preview {
			query = lockForUpdate(query)
		}
		if err := query.Find(&channels).Error; err != nil {
			return err
		}
		if len(channels) != len(ids) {
			return common.NewMessage("Channel does not exist")
		}
		versions := make([]string, len(channels))
		var monitorIDs []int
		for i := range channels {
			if edit.FieldPassthrough != nil && channels[i].Type != channels[0].Type {
				return common.NewMessage("Invalid parameters")
			}
			ch := &channels[i]
			versions[i] = ch.ChannelEditVersion()
			if byID[ch.Id].Monitor != nil {
				monitorIDs = append(monitorIDs, ch.Id)
			}
			if edit.Channels != nil && !hmac.Equal([]byte(versions[i]), []byte(byID[ch.Id].Version)) {
				result.InvalidID = ch.Id
				return common.NewMessage("Channel settings changed. Reload the editor.")
			}
		}
		monitors, err := batchMonitorConfigs(tx, monitorIDs, !edit.Preview)
		if err != nil {
			return err
		}
		snapshot, err := common.Marshal([]any{rows, versions, pools})
		if err != nil {
			return err
		}
		result.Revision = common.GenerateHMAC("channel-batch-v2:" + string(snapshot))
		if !edit.Preview && !hmac.Equal([]byte(edit.Revision), []byte(result.Revision)) {
			return common.NewMessage("Channel settings changed. Preview the changes again.")
		}
		priorities := map[int64][]int{}
		for i := range channels {
			ch := &channels[i]
			row := byID[ch.Id]
			change := ChannelEditChange{ID: ch.Id}
			if edit.Preview {
				change.Name = ch.Name
			}
			result.InvalidID = ch.Id
			updates, err := row.plan(ch, &result, &change)
			if err != nil {
				return err
			}
			if row.Type != nil || row.Key != nil {
				previousType, previousKey := ch.Type, ch.Key
				if row.Type != nil && *row.Type != ch.Type {
					ch.Type = *row.Type
					updates["type"] = ch.Type
					change.Fields = append(change.Fields, "type")
				}
				if row.Key != nil {
					if err := row.Key.apply(ch); err != nil {
						return err
					}
					if previousKey != ch.Key {
						updates["key"] = ch.Key
						if ch.ChannelInfo.IsMultiKey {
							updates["channel_info"] = ch.ChannelInfo
						}
					}
					// Do not expose a credential equality test during preview.
					change.Fields = append(change.Fields, "key")
				}
				if err := validateProvider(ch, previousType, previousKey); err != nil {
					return err
				}
			}
			if row.FieldPassthrough != nil {
				before := len(change.Fields)
				if err := ch.editFieldPassthrough(*row.FieldPassthrough, &change); err != nil {
					return err
				}
				if len(change.Fields) != before {
					updates["settings"] = ch.OtherSettings
				}
			}
			if row.Monitor != nil {
				current := monitors[ch.Id]
				cfg, err := row.Monitor.plan(tx, ch, current, validateMonitor)
				if err != nil {
					return err
				}
				if cfg != nil {
					change.Fields = append(change.Fields, "monitor")
					if !edit.Preview {
						if err := saveChannelMonitorConfig(tx.Session(&gorm.Session{Logger: logger.Discard}), cfg, current); err != nil {
							return err
						}
					}
				}
			}
			result.InvalidID = 0
			if len(change.Fields) == 0 {
				continue
			}
			result.Changes = append(result.Changes, change)
			if edit.Preview || len(updates) == 0 {
				continue
			}
			// Database errors and slow-query logs must not interpolate credentials.
			write := tx.Session(&gorm.Session{Logger: logger.Discard}).Model(&Channel{}).Where("id = ?", ch.Id)
			if err := write.Updates(updates).Error; err != nil {
				return err
			}
			if updates["priority"] != nil {
				p := ch.GetPriority()
				priorities[p] = append(priorities[p], ch.Id)
			}
			_, tagChanged := updates["tag"]
			if updates["models"] != nil || updates["group"] != nil || updates["weight"] != nil || tagChanged {
				if err := ch.UpdateAbilities(tx); err != nil {
					return err
				}
			}
		}
		if edit.Preview || len(result.Changes) == 0 {
			return nil
		}
		for priority, channelIDs := range priorities {
			if err := applyManualChannelManagedOverrides(tx, channelIDs, nil, &priority); err != nil {
				return err
			}
		}
		return bumpSyncTopic(tx, SyncTopicChannels)
	})
	return result, err
}
