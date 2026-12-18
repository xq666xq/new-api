package controller

import (
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
)

// The routes require read or write. Sensitive fields additionally require
// the permission of both the operator and any personal access token in use.
func canBatchEditSensitiveSettings(c *gin.Context) bool {
	if c.GetBool("use_access_token") && !service.AccessTokenScopeGranted(c.GetStringSlice("access_token_scopes"), service.AccessTokenScopeOf(authz.ChannelSensitiveWrite)) {
		return false
	}
	return authz.Can(c.GetInt("id"), c.GetInt("role"), authz.ChannelSensitiveWrite)
}

func GetChannelEditDetails(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	var request struct {
		IDs []int `json:"ids"`
	}
	if common.DecodeJsonBody(c.Request.Body, &request) != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	sensitive := canBatchEditSensitiveSettings(c)
	rows, err := model.GetChannelEditDetails(request.IDs, sensitive)
	if err != nil {
		if msg, ok := errors.AsType[*common.Message](err); ok {
			common.ApiError(c, msg)
		} else {
			common.ApiErrorT(c, "Failed to fetch channels. Please try again later")
		}
		return
	}
	common.ApiSuccess(c, rows)
}

// Login plugins require their own credential checks and may call the network.
// Their provider and credentials must be managed through the single editor.
func validateBatchProvider(ch *model.Channel, previousType int, previousKey string) error {
	invalid := common.NewMessage("Check the channel type, address and key in the individual editor.")
	if _, ok := constant.ChannelTypeNames[ch.Type]; !ok || ch.Type <= 0 || ch.Type == constant.ChannelTypeTaskPlugin || previousType == constant.ChannelTypeTaskPlugin {
		return invalid
	}
	if ch.Type != previousType {
		if ch.Type == constant.ChannelTypeCodex || previousType == constant.ChannelTypeCodex || ch.Type == constant.ChannelTypeVertexAi || previousType == constant.ChannelTypeVertexAi {
			return invalid
		}
		if strings.TrimSpace(ch.GetBaseURL()) == "" {
			return invalid
		}
		if ch.BaseURL != nil && strings.TrimSpace(*ch.BaseURL) == "" && constant.GetChannelBaseURL(previousType) != ch.GetBaseURL() && previousKey != "" {
			old := (&model.Channel{Key: previousKey}).GetKeys()
			for _, key := range ch.GetKeys() {
				if slices.Contains(old, key) {
					return common.NewMessage("Provide a new API key when changing the default upstream.")
				}
			}
		}
	}
	if strings.TrimSpace(ch.Key) == "" || service.CheckSubmittedPluginCredentials(ch.Type, "", ch.Key, previousKey) != nil {
		return invalid
	}
	// The transaction already validated the pool. Avoid a separate DB read in ValidateSettings.
	checked := *ch
	checked.ProxyId = nil
	if err := checked.ValidateSettings(); err != nil {
		return invalid
	}
	if checked.GetSetting().TaskPluginKey != "" && checked.Type != constant.ChannelTypeNewAPI {
		return invalid
	}
	keys := []string{ch.Key}
	if ch.ChannelInfo.IsMultiKey {
		keys = ch.GetKeys()
	}
	if len(keys) == 0 {
		return invalid
	}
	for _, key := range keys {
		if strings.TrimSpace(key) == "" {
			return invalid
		}
		if ch.Type == constant.ChannelTypeAws {
			parts := strings.Split(key, "|")
			if (len(parts) != 2 && len(parts) != 3) || slices.Contains(parts, "") {
				return invalid
			}
		}
		if ch.Type == constant.ChannelTypeVertexAi && checked.GetOtherSettings().VertexKeyType != dto.VertexKeyTypeAPIKey {
			var credentials struct {
				Email      string `json:"client_email"`
				PrivateKey string `json:"private_key"`
			}
			if common.UnmarshalJsonStr(key, &credentials) != nil || credentials.Email == "" || credentials.PrivateKey == "" {
				return invalid
			}
		}
		checked.Key = key
		if err := validateChannel(&checked, false); err != nil {
			return invalid
		}
	}
	return nil
}

func validateBatchMonitor(cfg *model.ChannelMonitorConfig, models []string) error {
	if err := normalizeMonitorRequestSettings(&cfg.EndpointType, &cfg.Stream, &cfg.Headers, &cfg.BodyMode, &cfg.BodyJson); err != nil {
		return common.NewMessage("Invalid parameters")
	}
	if utf8.RuneCountInString(cfg.Remark) > 255 ||
		cfg.IntervalSeconds < model.MonitorMinIntervalSeconds || cfg.IntervalSeconds > model.MonitorMaxIntervalSeconds ||
		cfg.JitterSeconds < 0 || cfg.JitterSeconds >= cfg.IntervalSeconds {
		return common.NewMessage("Invalid parameters")
	}
	if err := normalizeMonitorScheduleSettings(cfg); err != nil {
		return common.NewMessage("Invalid parameters")
	}
	selected := intersectModels(cfg.GetMonitoredModels(), models)
	if cfg.Enabled && len(selected) == 0 {
		return common.NewMessage("Pick at least one model")
	}
	return cfg.SetMonitoredModels(selected)
}

func BatchEditChannels(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	var edit model.ChannelBatchEdit
	if err := common.DecodeJsonBody(c.Request.Body, &edit); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	sensitive := edit.Sensitive()
	verify := edit.Key != nil || edit.Type != nil
	for _, row := range edit.Channels {
		sensitive = sensitive || row.Sensitive()
		verify = verify || row.Key != nil || row.Type != nil
	}
	if sensitive && !canBatchEditSensitiveSettings(c) {
		common.ApiErrorT(c, "Unauthorized, insufficient privileges")
		return
	}
	if verify && !edit.Preview {
		context, err := common.Marshal(gin.H{"revision": edit.Revision})
		if err != nil {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		if middleware.RequireSecurityProof(c, service.VerificationOperation{Scope: service.VerificationScopeChannelBatchWrite, Context: context}) == nil {
			return
		}
	}
	result, err := model.EditChannels(edit, validateBatchProvider, validateBatchMonitor)
	if err != nil {
		if msg, ok := errors.AsType[*common.Message](err); ok {
			common.ApiErrorStatus(c, http.StatusOK, msg, gin.H{"channel_id": result.InvalidID})
		} else {
			common.ApiErrorT(c, "Failed to update channel")
		}
		return
	}
	if !edit.Preview && len(result.Changes) > 0 {
		model.InitChannelCache()
		var reconnect []int
		for _, change := range result.Changes {
			if slices.Contains(change.Fields, "key") || slices.Contains(change.Fields, "type") {
				reconnect = append(reconnect, change.ID)
			}
		}
		if len(reconnect) > 0 {
			closeActiveChannelWebSockets(reconnect)
		}
		for _, address := range result.PreviousProxies {
			service.InvalidateProxyClient(address)
		}
		for _, id := range result.PreviousPoolIDs {
			service.InvalidateProxyClient(model.ResolvePoolProxy(id))
		}
		recordManageAudit(c, "channel.edit_batch", map[string]any{"count": len(result.Changes), "changes": result.Changes})
	}
	common.ApiSuccess(c, result)
}
