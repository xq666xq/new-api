package controller

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestGetChannelDefaultBaseURLsUsesBuiltInDefaults(t *testing.T) {
	originalBaseURLs := constant.ChannelBaseURLs
	constant.ChannelBaseURLs = append([]string(nil), originalBaseURLs...)
	constant.ChannelBaseURLs[constant.ChannelTypeDeepSeek] = "https://deepseek.server.example"
	t.Cleanup(func() {
		constant.ChannelBaseURLs = originalBaseURLs
	})

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/channel/default_base_urls", nil)
	GetChannelDefaultBaseURLs(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool           `json:"success"`
		Data    map[int]string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	assert.Equal(t, "https://deepseek.server.example", response.Data[constant.ChannelTypeDeepSeek])
	assert.Equal(t, "https://api.openai.com", response.Data[constant.ChannelTypeOpenAI])
	assert.NotContains(t, response.Data, constant.ChannelTypeAzure)
	assert.NotContains(t, response.Data, constant.ChannelTypeNewAPI)
	assert.NotContains(t, response.Data, constant.ChannelTypeTaskPlugin)
}

func TestValidateChannelProxy(t *testing.T) {
	tests := []struct {
		name    string
		proxy   string
		wantErr bool
	}{
		{name: "empty"},
		{name: "http", proxy: "http://proxy.example:8080"},
		{name: "https", proxy: "https://proxy.example:8443"},
		{name: "socks5", proxy: "socks5://proxy.example"},
		{name: "socks5h", proxy: "socks5h://proxy.example:1080/"},
		{name: "unsupported", proxy: "ftp://proxy.example", wantErr: true},
		{name: "path", proxy: "socks5://proxy.example:1080/path", wantErr: true},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			setting, err := common.Marshal(dto.ChannelSettings{Proxy: test.proxy})
			require.NoError(t, err)
			channel := &model.Channel{
				Type:    constant.ChannelTypeOpenAI,
				Setting: common.GetPointer(string(setting)),
			}

			err = validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "invalid channel proxy")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestValidateChannelRequiresNewAPIBaseURL(t *testing.T) {
	tests := []struct {
		name    string
		baseURL *string
		wantErr bool
	}{
		{name: "missing", wantErr: true},
		{name: "blank", baseURL: common.GetPointer("  "), wantErr: true},
		{name: "configured", baseURL: common.GetPointer("https://new-api.example")},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			channel := &model.Channel{
				Type:    constant.ChannelTypeNewAPI,
				BaseURL: test.baseURL,
			}

			err := validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "New API channel base URL cannot be empty")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestNewAPIChannelRegistration(t *testing.T) {
	apiType, ok := common.ChannelType2APIType(constant.ChannelTypeNewAPI)

	require.True(t, ok)
	assert.Equal(t, constant.APITypeNewAPI, apiType)
	assert.Equal(t, "New API", constant.GetChannelTypeName(constant.ChannelTypeNewAPI))
	require.Greater(t, len(constant.ChannelBaseURLs), constant.ChannelTypeNewAPI)
	assert.Empty(t, constant.ChannelBaseURLs[constant.ChannelTypeNewAPI])
}

func TestResponsesCompactChannelSupport(t *testing.T) {
	tests := []struct {
		name        string
		channelType int
		apiType     int
		want        bool
	}{
		{name: "OpenAI", channelType: constant.ChannelTypeOpenAI, apiType: constant.APITypeOpenAI, want: true},
		{name: "Azure", channelType: constant.ChannelTypeAzure, apiType: constant.APITypeOpenAI, want: true},
		{name: "Codex", channelType: constant.ChannelTypeCodex, apiType: constant.APITypeCodex, want: true},
		{name: "Advanced Custom", channelType: constant.ChannelTypeAdvancedCustom, apiType: constant.APITypeAdvancedCustom, want: true},
		{name: "Sub2API", channelType: constant.ChannelTypeSub2API, apiType: constant.APITypeSub2API, want: true},
		{name: "New API", channelType: constant.ChannelTypeNewAPI, apiType: constant.APITypeNewAPI, want: true},
		{name: "Anthropic", channelType: constant.ChannelTypeAnthropic, apiType: constant.APITypeAnthropic, want: false},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assert.Equal(t, test.want, common.SupportsResponsesCompact(test.channelType, test.apiType))
		})
	}
}

func TestMultiprotocolGatewayEndpointTypes(t *testing.T) {
	want := []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAIResponseCompact,
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeGemini,
		constant.EndpointTypeOpenAIAlphaSearch,
	}

	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeNewAPI, "gpt-5"))
	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeSub2API, "gpt-5"))
}

func TestCopyChannelRejectsInvalidLegacyProxySettings(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	settingBytes, err := common.Marshal(dto.ChannelSettings{
		Proxy: "socks5://proxy.example/legacy-path",
	})
	require.NoError(t, err)
	setting := string(settingBytes)
	origin := &model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Name:    "legacy proxy channel",
		Key:     "test-key",
		Models:  "gpt-test",
		Group:   "default",
		Setting: &setting,
	}
	require.NoError(t, db.Create(origin).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", origin.Id)}}
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/copy", nil)

	CopyChannel(ctx)

	assert.Contains(t, recorder.Body.String(), "invalid channel settings")
	var channelCount int64
	require.NoError(t, db.Model(&model.Channel{}).Count(&channelCount).Error)
	assert.Equal(t, int64(1), channelCount)
}

func TestCopyChannelWithMonitoring(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{
		{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"},
	} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skipf("%s not configured", dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.ChannelMonitorConfig{}, &model.SystemTask{}))
			source := model.Channel{Name: "Original", Type: constant.ChannelTypeOpenAI, Models: "a,b", Group: "default", Balance: 12, UsedQuota: 34}
			require.NoError(t, db.Create(&source).Error)
			target := fmt.Sprintf("/api/channel/copy/%d", source.Id)
			copyChannel := func(query string) *model.Channel {
				t.Helper()
				response, raw := callChannelAPI(t, CopyChannel, http.MethodPost, target+query, "", idParam(source.Id))
				require.True(t, response.Success, raw)
				var data struct {
					ID int `json:"id"`
				}
				require.NoError(t, common.Unmarshal(response.Data, &data))
				require.NotEqual(t, source.Id, data.ID)
				copied, err := model.GetChannelById(data.ID, false)
				require.NoError(t, err)
				return copied
			}

			response, _ := callChannelAPI(t, CopyChannel, http.MethodPost, target+"?name=++", "", idParam(source.Id))
			require.False(t, response.Success)
			plain := copyChannel("")
			assert.Equal(t, source.Name, plain.Name)
			assert.Zero(t, plain.Balance)
			assert.Zero(t, plain.UsedQuota)
			cfg, err := model.GetChannelMonitorConfig(plain.Id)
			require.NoError(t, err)
			assert.Nil(t, cfg)

			original := model.ChannelMonitorConfig{
				ChannelId: source.Id, Enabled: true, Managed: true, Stream: false,
				MonitorMode: model.ChannelMonitorModeBannedOnly, EndpointType: "openai",
				IntervalSeconds: 240, JitterSeconds: 12, MonitoredModels: model.JSONValue(`["a"]`),
				PolicyData: model.JSONValue(`{"curfew":{"enabled":true,"start":"22:00","end":"06:00"}}`),
				TemplateId: 9, TemplateName: "custom", Headers: model.JSONValue(`[{"key":"X-Test","value":"one"}]`),
				BodyMode: model.MonitorBodyModeMerge, BodyJson: `{"input":"test"}`, Remark: "saved",
				LastCheckedAt: 100, NextCheckAt: -1, ErrorProbeModels: model.JSONValue(`["a"]`), CreatedTime: 1, UpdatedTime: 2,
			}
			require.NoError(t, db.Create(&original).Error)
			before, err := model.GetChannelMonitorConfig(source.Id)
			require.NoError(t, err)
			require.NotNil(t, before)
			copied := copyChannel("?name=+New+%26+Backup+&suffix=_old&reset_balance=false")
			assert.Equal(t, "New & Backup", copied.Name)
			assert.Equal(t, source.Balance, copied.Balance)
			assert.Equal(t, source.UsedQuota, copied.UsedQuota)
			cfg, err = model.GetChannelMonitorConfig(copied.Id)
			require.NoError(t, err)
			require.NotNil(t, cfg)
			assert.NotEqual(t, before.Id, cfg.Id)
			assert.Greater(t, cfg.CreatedTime, before.CreatedTime)
			assert.Greater(t, cfg.UpdatedTime, before.UpdatedTime)
			want := *before
			want.Id, want.ChannelId = cfg.Id, copied.Id
			want.CreatedTime, want.UpdatedTime = cfg.CreatedTime, cfg.UpdatedTime
			want.LastCheckedAt, want.NextCheckAt, want.ErrorProbeModels = 0, 0, nil
			assert.Equal(t, want, *cfg)
			require.NoError(t, db.Model(cfg).Update("stream", true).Error)
			after, err := model.GetChannelMonitorConfig(source.Id)
			require.NoError(t, err)
			assert.Equal(t, before, after)

			require.NoError(t, db.Model(&original).Update("enabled", false).Error)
			paused := copyChannel("")
			cfg, err = model.GetChannelMonitorConfig(paused.Id)
			require.NoError(t, err)
			require.NotNil(t, cfg)
			assert.False(t, cfg.Enabled)
			assert.Equal(t, before.MonitoredModels, cfg.MonitoredModels)

			// A failed monitor insert must roll back both the channel and its abilities.
			require.NoError(t, db.Callback().Create().Before("gorm:create").Register("test:fail_monitor", func(tx *gorm.DB) {
				if _, ok := tx.Statement.Dest.(*model.ChannelMonitorConfig); ok {
					tx.AddError(fmt.Errorf("monitor write failed"))
				}
			}))
			response, _ = callChannelAPI(t, CopyChannel, http.MethodPost, target, "", idParam(source.Id))
			require.False(t, response.Success)
			var count int64
			require.NoError(t, db.Model(&model.Channel{}).Count(&count).Error)
			assert.Equal(t, int64(4), count)
			require.NoError(t, db.Model(&model.Ability{}).Count(&count).Error)
			assert.Equal(t, int64(6), count)

			require.NoError(t, db.Delete(&original).Error)
			legacy := copyChannel("?suffix=_legacy")
			assert.Equal(t, "Original_legacy", legacy.Name)
			cfg, err = model.GetChannelMonitorConfig(legacy.Id)
			require.NoError(t, err)
			assert.Nil(t, cfg)
		})
	}
}

func TestDeleteChannelResetsProxyCacheWhenPreReadFails(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	service.ResetProxyClientCache()
	t.Cleanup(service.ResetProxyClientCache)

	proxyURL := "http://proxy.example:8080"
	beforeDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: "999999"}}
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/999999", nil)

	DeleteChannel(ctx)

	assert.Contains(t, recorder.Body.String(), `"success":true`)
	afterDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)
	assert.NotSame(t, beforeDelete, afterDelete)
}

func TestDeleteChannelBatchReportsAndAuditsActualDeletedCount(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	channel := &model.Channel{Name: "existing", Key: "test-key"}
	require.NoError(t, db.Create(channel).Error)

	requestBody, err := common.Marshal(ChannelBatch{Ids: []int{channel.Id, 999999}})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/batch", bytes.NewReader(requestBody))
	ctx.Request.Header.Set("Content-Type", "application/json")

	DeleteChannelBatch(ctx)

	var response struct {
		Success bool  `json:"success"`
		Data    int64 `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.True(t, response.Success)
	assert.Equal(t, int64(1), response.Data)

	var auditLog model.AuditLog
	require.NoError(t, db.Order("id desc").First(&auditLog).Error)
	var auditData struct {
		Operation struct {
			Params map[string]any `json:"params"`
		} `json:"op"`
	}
	encodedAudit, err := common.Marshal(auditLog.Other)
	require.NoError(t, err)
	require.NoError(t, common.Unmarshal(encodedAudit, &auditData))
	assert.Equal(t, float64(1), auditData.Operation.Params["count"])
}

func TestSettleTestQuotaUsesTieredBilling(t *testing.T) {
	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode:   "tiered_expr",
			ExprString:    `param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`,
			ExprHash:      billingexpr.ExprHashString(`param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`),
			GroupRatio:    1,
			EstimatedTier: "stream",
			QuotaPerUnit:  common.QuotaPerUnit,
			ExprVersion:   1,
		},
		BillingRequestInput: &billingexpr.RequestInput{
			Body: []byte(`{"stream":true}`),
		},
	}

	quota, result := settleTestQuota(info, types.PriceData{
		ModelRatio:      1,
		CompletionRatio: 2,
	}, &dto.Usage{
		PromptTokens: 1000,
	})

	require.Equal(t, 1500, quota)
	require.NotNil(t, result)
	require.Equal(t, "stream", result.MatchedTier)
}

func TestBuildTestLogOtherInjectsTieredInfo(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())

	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode: "tiered_expr",
			ExprString:  `tier("base", p * 2)`,
		},
		ChannelMeta: &relaycommon.ChannelMeta{},
	}
	priceData := types.PriceData{
		GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1},
	}
	usage := &dto.Usage{
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: 12,
		},
	}

	requestRules := []billingexpr.RequestRuleTrace{{
		Cond:       `param("service_tier") == "fast"`,
		Multiplier: 2,
		Matched:    true,
	}}
	other := buildTestLogOther(ctx, info, priceData, usage, &billingexpr.TieredResult{
		MatchedTier:  "base",
		RequestRules: requestRules,
	})

	fields := other.Snapshot()
	require.Equal(t, "tiered_expr", fields["billing_mode"])
	require.Equal(t, "base", fields["matched_tier"])
	require.Equal(t, requestRules, fields["request_rules"])
	require.NotEmpty(t, fields["expr_b64"])
}

func TestResolveChannelTestUserIDUsesRequestUser(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("id", 2)

	userID, err := resolveChannelTestUserID(ctx)

	require.NoError(t, err)
	require.Equal(t, 2, userID)
}

func TestSelectChannelsForAutomaticTestPassiveRecoveryOnlyUsesAutoDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModePassiveRecovery)

	require.Len(t, selected, 1)
	require.Equal(t, 2, selected[0].Id)
}

func TestSelectChannelsForAutomaticTestScheduledSkipsManualDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeScheduledAll)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 2, selected[1].Id)
}

func TestSelectChannelsForAutomaticTestAutoBanOnlyUsesEligibleChannels(t *testing.T) {
	autoBanEnabled := 1
	autoBanDisabled := 0
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled, AutoBan: &autoBanEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled, AutoBan: &autoBanDisabled},
		{Id: 3, Status: common.ChannelStatusAutoDisabled, AutoBan: &autoBanEnabled},
		{Id: 4, Status: common.ChannelStatusManuallyDisabled, AutoBan: &autoBanEnabled},
		{Id: 5, Status: common.ChannelStatusEnabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeAutoBanOnly)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 3, selected[1].Id)
}

func TestRunChannelTestWorkersHonorsConfiguredConcurrency(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	release := make(chan struct{})
	var active atomic.Int32
	var maxActive atomic.Int32
	progress := make([]int, 0, len(channels)+1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runChannelTestWorkers(
			context.Background(),
			channels,
			2,
			func(_ context.Context, _ *model.Channel) channelTestSummary {
				current := active.Add(1)
				defer active.Add(-1)
				for {
					observed := maxActive.Load()
					if current <= observed || maxActive.CompareAndSwap(observed, current) {
						break
					}
				}
				started <- struct{}{}
				<-release
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	select {
	case <-started:
		t.Fatal("started more channel tests than the configured concurrency")
	default:
	}
	close(release)

	summary := <-summaryResult

	assert.Equal(t, int32(2), maxActive.Load())
	assert.Equal(t, channelTestSummary{Tested: 4, Succeeded: 4}, summary)
	assert.Equal(t, []int{0, 1, 2, 3, 4}, progress)
}

func TestRunChannelTestWorkersStopsAfterCancellation(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	ctx, cancel := context.WithCancel(context.Background())
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	progress := make([]int, 0, 1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runChannelTestWorkers(
			ctx,
			channels,
			2,
			func(ctx context.Context, _ *model.Channel) channelTestSummary {
				started <- struct{}{}
				<-ctx.Done()
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	cancel()

	summary := <-summaryResult

	select {
	case <-started:
		t.Fatal("started another channel test after cancellation")
	default:
	}
	assert.Equal(t, channelTestSummary{Tested: 2, Succeeded: 2}, summary)
	assert.Equal(t, []int{0}, progress)
}

func TestTestAllChannelsRejectsExistingActiveTask(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.SystemTaskLock{}))

	existing, err := model.CreateSystemTask(model.SystemTaskTypeChannelTest, nil, nil)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/test", nil)

	TestAllChannels(ctx)

	require.Equal(t, http.StatusConflict, recorder.Code)
	require.Contains(t, recorder.Body.String(), existing.TaskID)
	require.Contains(t, recorder.Body.String(), "A channel test task is already running or queued")
}

func TestApplyMonitorRequestBodyMergesConfiguredFields(t *testing.T) {
	request := &dto.GeneralOpenAIRequest{
		Model:    "model-a",
		Messages: []dto.Message{{Role: "user", Content: "hi"}},
	}
	config := &model.ChannelMonitorConfig{BodyMode: "merge", BodyJson: `{"max_tokens":32}`}

	converted, err := applyMonitorRequestBody(request, config)
	require.NoError(t, err)
	actual, ok := converted.(*dto.GeneralOpenAIRequest)
	require.True(t, ok)
	require.NotNil(t, actual.MaxTokens)
	assert.EqualValues(t, 32, *actual.MaxTokens)
	assert.Equal(t, "model-a", actual.Model)
	require.Len(t, actual.Messages, 1)
}

func TestBuildMonitorRequestUsesEndpointNativePayload(t *testing.T) {
	claudeRequest, ok := buildMonitorRequest(
		"claude-sonnet-4",
		string(constant.EndpointTypeAnthropic),
		nil,
		false,
	).(*dto.ClaudeRequest)
	require.True(t, ok)
	assert.Equal(t, "claude-sonnet-4", claudeRequest.Model)
	require.Len(t, claudeRequest.Messages, 1)

	geminiRequest, ok := buildMonitorRequest(
		"gemini-2.5-pro",
		string(constant.EndpointTypeGemini),
		nil,
		false,
	).(*dto.GeminiChatRequest)
	require.True(t, ok)
	require.Len(t, geminiRequest.Contents, 1)
	require.Len(t, geminiRequest.Contents[0].Parts, 1)
	assert.Equal(t, "hi", geminiRequest.Contents[0].Parts[0].Text)
}

func TestApplyMonitorQuestionUsesEndpointConversationField(t *testing.T) {
	const question = "Explain what an API health check is."

	t.Run("openai chat", func(t *testing.T) {
		request := &dto.GeneralOpenAIRequest{
			Messages: []dto.Message{{
				Role: "user",
				Content: []any{
					map[string]any{"type": "text", "text": "template", "cache_control": map[string]any{"type": "ephemeral"}},
				},
			}},
		}

		require.NoError(t, applyMonitorQuestion(request, question))
		content, ok := request.Messages[0].Content.([]any)
		require.True(t, ok)
		block, ok := content[0].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, question, block["text"])
		assert.NotNil(t, block["cache_control"])
	})

	t.Run("anthropic", func(t *testing.T) {
		request := &dto.ClaudeRequest{
			Messages: []dto.ClaudeMessage{{Role: "user", Content: "template"}},
		}

		require.NoError(t, applyMonitorQuestion(request, question))
		assert.Equal(t, question, request.Messages[0].Content)
	})

	t.Run("gemini", func(t *testing.T) {
		request := &dto.GeminiChatRequest{
			Contents: []dto.GeminiChatContent{{Role: "user", Parts: []dto.GeminiPart{{Text: "template"}}}},
		}

		require.NoError(t, applyMonitorQuestion(request, question))
		assert.Equal(t, question, request.Contents[0].Parts[0].Text)
	})

	t.Run("responses", func(t *testing.T) {
		request := &dto.OpenAIResponsesRequest{
			Input: []byte(`[{"type":"message","role":"user","content":[{"type":"input_text","text":"template"}]}]`),
		}

		require.NoError(t, applyMonitorQuestion(request, question))
		var input []dto.Input
		require.NoError(t, common.Unmarshal(request.Input, &input))
		require.Len(t, input, 1)
		var content []map[string]any
		require.NoError(t, common.Unmarshal(input[0].Content, &content))
		require.Len(t, content, 1)
		assert.Equal(t, question, content[0]["text"])
	})
}

func TestSelectMonitorQuestionFallsBackAndUsesPersistedEntry(t *testing.T) {
	id, content := selectMonitorQuestion(nil)
	assert.Zero(t, id)
	assert.Equal(t, defaultMonitorProbeQuestion, content)

	id, content = selectMonitorQuestion([]*model.MonitorQuestion{{Id: 9, Content: "What does HTTP 404 mean?"}})
	assert.Equal(t, 9, id)
	assert.Equal(t, "What does HTTP 404 mean?", content)
}

func TestApplyMonitorRequestHeadersAllowsClientIdentityAndBlocksProtectedHeaders(t *testing.T) {
	headerJSON, err := common.Marshal([]model.ChannelMonitorHeader{
		{Key: "X-Monitor", Value: "enabled"},
		{Key: "Authorization", Value: "Bearer forged"},
		{Key: "ChatGPT-Account-Id", Value: "forged-account"},
		{Key: "Content-Length", Value: "1"},
		{Key: "User-Agent", Value: "codex-tui/0.145.0"},
		{Key: "X-Client-Request-Id", Value: "request-123"},
		{Key: "X-Codex-Beta-Features", Value: "remote_compaction_v2"},
	})
	require.NoError(t, err)
	config := &model.ChannelMonitorConfig{Headers: model.JSONValue(headerJSON)}
	request := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	overrides := applyMonitorRequestHeaders(request, config)

	assert.Equal(t, "enabled", request.Header.Get("X-Monitor"))
	assert.Empty(t, request.Header.Get("Authorization"))
	assert.Empty(t, request.Header.Get("ChatGPT-Account-Id"))
	assert.Empty(t, request.Header.Get("Content-Length"))
	assert.Equal(t, "codex-tui/0.145.0", request.Header.Get("User-Agent"))
	assert.Equal(t, "request-123", request.Header.Get("X-Client-Request-Id"))
	assert.Equal(t, "remote_compaction_v2", request.Header.Get("X-Codex-Beta-Features"))
	assert.Equal(t, "codex-tui/0.145.0", overrides["user-agent"])
	assert.Equal(t, "request-123", overrides["x-client-request-id"])
	assert.NotContains(t, overrides, "authorization")
	assert.NotContains(t, overrides, "chatgpt-account-id")
}

// TestAbnormalStreamEndErrorClassifiesProbeOutcome guards the probe-success
// contract: a streamed relay handler returns nil no matter how the stream ended,
// so the probe classifies the outcome from StreamStatus itself. A clean end
// (Done/EOF/HandlerStop) must stay a success (nil error), while a truncation
// caused by the probe timeout, a mid-stream abort, a scanner error, a keepalive
// failure, or a panic must become a probe failure. Without this, a channel that
// never finishes streaming within the probe timeout was recorded as 成功 with
// latency pinned to the timeout.
func TestAbnormalStreamEndErrorClassifiesProbeOutcome(t *testing.T) {
	tests := []struct {
		name    string
		reason  relaycommon.StreamEndReason
		endErr  error
		wantErr bool
	}{
		{name: "nil status is normal"},
		{name: "done", reason: relaycommon.StreamEndReasonDone},
		{name: "eof", reason: relaycommon.StreamEndReasonEOF},
		{name: "handler stop", reason: relaycommon.StreamEndReasonHandlerStop},
		{name: "timeout", reason: relaycommon.StreamEndReasonTimeout, wantErr: true},
		{name: "client gone", reason: relaycommon.StreamEndReasonClientGone, endErr: context.DeadlineExceeded, wantErr: true},
		{name: "scanner error", reason: relaycommon.StreamEndReasonScannerErr, endErr: fmt.Errorf("boom"), wantErr: true},
		{name: "ping fail", reason: relaycommon.StreamEndReasonPingFail, wantErr: true},
		{name: "panic", reason: relaycommon.StreamEndReasonPanic, wantErr: true},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var status *relaycommon.StreamStatus
			if test.name != "nil status is normal" {
				status = relaycommon.NewStreamStatus()
				status.SetEndReason(test.reason, test.endErr)
			}

			err := abnormalStreamEndError(status)

			if test.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestBatchEditChannels(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{
		{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"},
	} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skipf("%s not configured", dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.ProxyPool{}, &model.SystemTask{}, &model.ChannelMonitorConfig{}, &model.MonitorTemplate{}))
			pool := model.ProxyPool{Name: "office", URL: "http://proxy.test:8888"}
			require.NoError(t, db.Create(&pool).Error)
			for _, id := range []int{1, 2, 3} {
				ch := model.Channel{
					Id: id, Name: fmt.Sprintf("channel-%d", id), Key: "test-only", Type: constant.ChannelTypeOpenAI,
					Models: fmt.Sprintf("a,old-%d", id), Group: "default,old", Status: common.ChannelStatusEnabled,
					Weight: common.GetPointer(uint(8)), Priority: common.GetPointer(int64(9)), AutoBan: common.GetPointer(1),
					Setting:        common.GetPointer(fmt.Sprintf(`{"proxy":"http://user:private@proxy.test:8080","unknown":9007199254740993,"system_prompt":"own-%d","pass_through_body_enabled":true}`, id)),
					ModelMapping:   common.GetPointer(fmt.Sprintf(`{"a":"old","b":"own-%d"}`, id)),
					HeaderOverride: common.GetPointer(`{"*":true,"X-Keep":"private"}`),
					ParamOverride:  common.GetPointer(`{"nested":{"n":3}}`),
				}
				require.NoError(t, db.Create(&ch).Error)
				require.NoError(t, ch.AddAbilities(db))
			}
			require.NoError(t, db.Create(&model.ChannelManagedState{ChannelId: 1, ModelName: "a", BanState: model.ManagedBanStateBanned, PriorityManaged: true, ManagedPriority: 3}).Error)
			type response struct {
				Success bool                    `json:"success"`
				Message string                  `json:"message"`
				Data    model.ChannelEditResult `json:"data"`
			}
			request := func(edit model.ChannelBatchEdit) response {
				t.Helper()
				var out response
				recorder := modelManagementRequest(t, BatchEditChannels, http.MethodPut, "/api/channel/batch", edit, &out)
				require.NotContains(t, recorder.Body.String(), "private")
				return out
			}
			read := func(id int) model.Channel {
				t.Helper()
				var ch model.Channel
				require.NoError(t, db.First(&ch, id).Error)
				return ch
			}
			edit := model.ChannelBatchEdit{
				IDs: []int{2, 1, 1}, Preview: true, ChannelEdits: model.ChannelEdits{
					Models:     &model.ChannelListEdit{Mode: "append", Values: []string{"a", "new"}},
					Groups:     &model.ChannelListEdit{Mode: "remove", Values: []string{"old"}},
					Mapping:    &model.ChannelObjectEdit{Mode: "merge", Value: `{"a":"next"}`},
					Parameters: &model.ChannelObjectEdit{Mode: "merge", Value: `{"x":false}`},
					HeaderPass: common.GetPointer(false), BodyPass: common.GetPointer(false),
					Proxy:    &model.ChannelProxyEdit{Mode: "set", ID: pool.Id},
					Priority: common.GetPointer(int64(0)), Weight: common.GetPointer(uint(0)), AutoBan: common.GetPointer(false)},
			}
			// A personal token must not inherit its owner's sensitive permission.
			var restricted struct {
				Data []model.ChannelEditDetails `json:"data"`
			}
			rec := modelManagementRequest(t, func(c *gin.Context) {
				c.Set("use_access_token", true)
				c.Set("access_token_scopes", []string{"channel:read"})
				GetChannelEditDetails(c)
			}, http.MethodPost, "/api/channel/batch/details", gin.H{"ids": []int{1}}, &restricted)
			require.Len(t, restricted.Data, 1)
			assert.Equal(t, "channel-1", restricted.Data[0].Name)
			assert.Nil(t, restricted.Data[0].HeaderOverride)
			assert.Nil(t, restricted.Data[0].ParamOverride)
			assert.Nil(t, restricted.Data[0].Setting)
			assert.NotContains(t, rec.Body.String(), `"field_passthrough"`)
			assert.NotContains(t, rec.Body.String(), `"key":`)
			assert.NotContains(t, rec.Body.String(), "private")
			for _, granted := range []bool{false, true} {
				var preview response
				modelManagementRequest(t, func(c *gin.Context) {
					c.Set("use_access_token", true)
					scopes := []string{"channel:write"}
					if granted {
						scopes = append(scopes, "channel:sensitive_write")
					}
					c.Set("access_token_scopes", scopes)
					BatchEditChannels(c)
				}, http.MethodPut, "/api/channel/batch", edit, &preview)
				assert.Equal(t, granted, preview.Success)
			}
			first := request(edit)
			require.True(t, first.Success, first.Message)
			require.Len(t, first.Data.Changes, 2)
			assert.Equal(t, "channel-1", first.Data.Changes[0].Name)
			assert.ElementsMatch(t, []string{"models", "groups", "priority", "weight", "auto_ban", "model_mapping", "param_override", "pass_through_headers", "pass_through_body_enabled", "proxy"}, first.Data.Changes[0].Fields)
			assert.Equal(t, "a,old-1", read(1).Models)
			edit.Preview = false
			assert.False(t, request(edit).Success, "missing preview")
			edit.Revision = first.Data.Revision
			changedRequest := edit
			changedRequest.Priority = common.GetPointer(int64(4))
			assert.False(t, request(changedRequest).Success, "different edit with same revision")
			require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 2).Update("group", "default,old,extra").Error)
			assert.False(t, request(edit).Success, "stale preview")
			assert.Equal(t, "a,old-1", read(1).Models)
			edit.Preview = true
			edit.Revision = request(edit).Data.Revision
			edit.Preview = false
			saved := request(edit)
			require.True(t, saved.Success, saved.Message)
			require.Len(t, saved.Data.Changes, 2)
			for _, id := range []int{1, 2} {
				ch := read(id)
				assert.Equal(t, fmt.Sprintf("a,old-%d,new", id), ch.Models)
				assert.Equal(t, "test-only", ch.Key)
				assert.Equal(t, pool.Id, ch.GetProxyId())
				assert.False(t, ch.GetAutoBan())
				assert.Zero(t, ch.GetWeight())
				assert.Zero(t, ch.GetPriority())
				assert.Contains(t, *ch.Setting, `9007199254740993`)
				assert.JSONEq(t, fmt.Sprintf(`{"proxy":"","unknown":9007199254740993,"system_prompt":"own-%d","pass_through_body_enabled":false}`, id), *ch.Setting)
				assert.JSONEq(t, fmt.Sprintf(`{"a":"next","b":"own-%d"}`, id), *ch.ModelMapping)
				assert.JSONEq(t, `{"nested":{"n":3},"x":false}`, *ch.ParamOverride)
				assert.JSONEq(t, `{"X-Keep":"private"}`, *ch.HeaderOverride)
			}
			assert.Equal(t, "default", read(1).Group)
			assert.Equal(t, "default,extra", read(2).Group)
			assert.Equal(t, "a,old-3", read(3).Models)
			var abilities []model.Ability
			require.NoError(t, db.Where("channel_id = ?", 1).Order("model").Find(&abilities).Error)
			require.Len(t, abilities, 3)
			assert.False(t, abilities[0].Enabled)
			assert.True(t, abilities[1].Enabled)
			for _, a := range abilities {
				assert.Equal(t, "default", a.Group)
				require.NotNil(t, a.Priority)
				assert.Zero(t, *a.Priority)
				assert.Zero(t, a.Weight)
			}
			edit.Preview = true
			again := request(edit)
			require.True(t, again.Success, again.Message)
			assert.Empty(t, again.Data.Changes)
			for _, fields := range []model.ChannelEdits{
				{Groups: &model.ChannelListEdit{Mode: "remove", Values: []string{"default"}}},
				{Proxy: &model.ChannelProxyEdit{Mode: "set", ID: pool.Id + 1}},
				{Proxy: &model.ChannelProxyEdit{Mode: "set", URL: "file:///tmp/invalid"}},
				{Mapping: &model.ChannelObjectEdit{Mode: "merge", Value: `{"x":42}`}},
				{Headers: &model.ChannelObjectEdit{Mode: "replace", Value: `[]`}},
				{Models: &model.ChannelListEdit{Mode: "remove", Values: []string{"a", "old-2", "new"}}},
			} {
				bad := model.ChannelBatchEdit{IDs: []int{1, 2}, Preview: true, ChannelEdits: fields}
				assert.False(t, request(bad).Success)
			}
			clearEdit := model.ChannelBatchEdit{
				Preview: true, IDs: []int{1, 2}, ChannelEdits: model.ChannelEdits{
					Proxy:      &model.ChannelProxyEdit{Mode: "clear"},
					Mapping:    &model.ChannelObjectEdit{Mode: "clear"},
					Headers:    &model.ChannelObjectEdit{Mode: "replace", Value: `{"X-New":"ok"}`},
					HeaderPass: common.GetPointer(true)},
			}
			clearPreview := request(clearEdit)
			require.Len(t, clearPreview.Data.Changes, 2)
			assert.ElementsMatch(t, []string{"model_mapping", "header_override", "pass_through_headers", "proxy"}, clearPreview.Data.Changes[0].Fields)
			clearEdit.Revision = clearPreview.Data.Revision
			clearEdit.Preview = false
			require.True(t, request(clearEdit).Success)
			ch := read(1)
			assert.Zero(t, ch.GetProxyId())
			assert.Empty(t, *ch.ModelMapping)
			assert.JSONEq(t, `{"X-New":"ok","*":true}`, *ch.HeaderOverride)
			assert.Equal(t, "a,old-1,new", ch.Models)
			var logs []model.AuditLog
			require.NoError(t, db.Find(&logs).Error)
			require.Len(t, logs, 2)
			audit, err := common.Marshal(logs)
			require.NoError(t, err)
			assert.NotContains(t, string(audit), "private")

			// Clearing overrides leaves the independently controlled passthrough and other settings intact.
			headersOnly := model.ChannelBatchEdit{
				IDs: []int{1, 2}, Preview: true, ChannelEdits: model.ChannelEdits{Headers: &model.ChannelObjectEdit{Mode: "clear"}},
			}
			headersPreview := request(headersOnly)
			require.True(t, headersPreview.Success)
			require.Len(t, headersPreview.Data.Changes, 2)
			assert.Equal(t, []string{"header_override"}, headersPreview.Data.Changes[0].Fields)
			headersOnly.Preview, headersOnly.Revision = false, headersPreview.Data.Revision
			require.True(t, request(headersOnly).Success)
			assert.JSONEq(t, `{"*":true}`, *read(1).HeaderOverride)
			assert.Equal(t, ch.Setting, read(1).Setting)
			assert.Equal(t, ch.ParamOverride, read(1).ParamOverride)

			// A wildcard in the JSON must not bypass the task plugin restriction.
			require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 3).Updates(map[string]any{"type": constant.ChannelTypeTaskPlugin, "header_override": ""}).Error)
			assert.False(t, request(model.ChannelBatchEdit{IDs: []int{3}, Preview: true, ChannelEdits: model.ChannelEdits{Headers: &model.ChannelObjectEdit{Mode: "merge", Value: `{"*":true}`}}}).Success)
			assert.False(t, request(model.ChannelBatchEdit{IDs: []int{1, 3}, Preview: true, ChannelEdits: model.ChannelEdits{BodyPass: common.GetPointer(true)}}).Success)

			// A mixed batch has separate routing, priorities and proxy modes. No
			// secret or unrelated provider setting belongs in the editor response.
			var details struct {
				Data []model.ChannelEditDetails `json:"data"`
			}
			rec = modelManagementRequest(t, GetChannelEditDetails, http.MethodPost, "/api/channel/batch/details", gin.H{"ids": []int{2, 1}}, &details)
			require.Len(t, details.Data, 2)
			assert.NotContains(t, rec.Body.String(), "test-only")
			assert.NotContains(t, rec.Body.String(), `"key":`)
			assert.True(t, details.Data[0].HasKey)
			assert.NotContains(t, rec.Body.String(), "own-1")
			assert.Equal(t, "no-store", rec.Header().Get("Cache-Control"))
			firstVersion, secondVersion := details.Data[0].Version, details.Data[1].Version
			mixed := model.ChannelBatchEdit{Preview: true, Channels: []model.ChannelRowEdit{
				{ID: 2, Version: secondVersion, ChannelEdits: model.ChannelEdits{Priority: common.GetPointer(int64(8)), Name: common.GetPointer("Second"), Proxy: &model.ChannelProxyEdit{Mode: "set", URL: "http://private@local.test:99"}}},
				{ID: 1, Version: firstVersion, ChannelEdits: model.ChannelEdits{Priority: common.GetPointer(int64(14)), Tag: common.GetPointer("premium"), Proxy: &model.ChannelProxyEdit{Mode: "set", ID: pool.Id}, Mapping: &model.ChannelObjectEdit{Mode: "replace", Value: `{"a":"one"}`}}},
			}}
			duplicate := model.ChannelBatchEdit{Preview: true, Channels: []model.ChannelRowEdit{mixed.Channels[0], mixed.Channels[0]}}
			assert.False(t, request(duplicate).Success)
			mixedPreview := request(mixed)
			require.True(t, mixedPreview.Success, mixedPreview.Message)
			mixed.Preview = false
			mixed.Revision = mixedPreview.Data.Revision
			mixed.Channels[0].Name = common.GetPointer("tampered")
			assert.False(t, request(mixed).Success)
			mixed.Channels[0].Name = common.GetPointer("Second")
			assert.Zero(t, *read(1).Priority)
			require.True(t, request(mixed).Success)
			assert.False(t, request(mixed).Success, "stale editor snapshot")
			assert.Equal(t, "Second", read(2).Name)
			assert.Equal(t, "channel-1", read(1).Name)
			assert.JSONEq(t, `{"a":"one"}`, *read(1).ModelMapping)
			assert.Empty(t, *read(2).ModelMapping)
			assert.Equal(t, pool.Id, *read(1).ProxyId)
			assert.Contains(t, *read(2).Setting, "local.test")
			var managed model.ChannelManagedState
			require.NoError(t, db.Where("channel_id = ?", 1).First(&managed).Error)
			assert.Equal(t, int64(14), managed.OriginalPriority)
			for id, priority := range map[int]int64{1: 14, 2: 8} {
				var ability model.Ability
				require.NoError(t, db.Where("channel_id = ? AND model = ?", id, "a").First(&ability).Error)
				assert.Equal(t, priority, *ability.Priority)
				if id == 1 {
					assert.Equal(t, "premium", *ability.Tag)
					assert.False(t, ability.Enabled)
				}
			}
			require.NoError(t, db.Where("channel_id = ?", 1).Order("model").Find(&abilities).Error)
			// The bulk editor can change individual flags without replacing settings.
			const savedSettings = `{"allow_service_tier":true,"disable_store":true,"plugin_config":{"private":9007199254740993}}`
			require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 1).Update("settings", savedSettings).Error)
			require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 2).Update("type", constant.ChannelTypeAnthropic).Error)
			var fieldDetails struct {
				Data []struct {
					Version string          `json:"version"`
					Flags   map[string]bool `json:"field_passthrough"`
				} `json:"data"`
			}
			rec = modelManagementRequest(t, GetChannelEditDetails, http.MethodPost, "/api/channel/batch/details", gin.H{"ids": []int{1, 2, 3}}, &fieldDetails)
			require.Len(t, fieldDetails.Data, 3)
			assert.NotContains(t, rec.Body.String(), "plugin_config")
			assert.True(t, fieldDetails.Data[0].Flags["allow_service_tier"])
			assert.Nil(t, fieldDetails.Data[2].Flags, "plugin without a provider")
			flagsRequest := func(body gin.H) response {
				t.Helper()
				var out response
				modelManagementRequest(t, BatchEditChannels, http.MethodPut, "/api/channel/batch", body, &out)
				return out
			}
			for _, bad := range []struct {
				id    int
				flags gin.H
			}{
				{1, gin.H{"allow_speed": true}}, {1, gin.H{"allow_service_tier": nil}},
				{2, gin.H{"disable_store": true}}, {2, gin.H{"allow_speed": true, "plugin_config": false}},
				{3, gin.H{"allow_speed": true}},
			} {
				assert.False(t, flagsRequest(gin.H{"ids": []int{bad.id}, "preview": true, "field_passthrough": bad.flags}).Success, "%v", bad)
			}
			assert.False(t, flagsRequest(gin.H{"ids": []int{1, 2}, "preview": true, "field_passthrough": gin.H{"allow_service_tier": true}}).Success)
			flagsEdit := gin.H{"preview": true, "channels": []gin.H{
				{"id": 1, "version": fieldDetails.Data[0].Version, "field_passthrough": gin.H{"allow_service_tier": false, "disable_store": true}},
				{"id": 2, "version": fieldDetails.Data[1].Version, "field_passthrough": gin.H{"allow_speed": true, "claude_beta_query": true}},
			}}
			flagsPreview := flagsRequest(flagsEdit)
			require.True(t, flagsPreview.Success, flagsPreview.Message)
			require.Len(t, flagsPreview.Data.Changes, 2)
			assert.Equal(t, []string{"allow_service_tier"}, flagsPreview.Data.Changes[0].Fields)
			assert.ElementsMatch(t, []string{"allow_speed", "claude_beta_query"}, flagsPreview.Data.Changes[1].Fields)
			assert.Equal(t, savedSettings, read(1).OtherSettings)
			flagsEdit["preview"], flagsEdit["revision"] = false, flagsPreview.Data.Revision
			require.True(t, flagsRequest(flagsEdit).Success)
			assert.Contains(t, read(1).OtherSettings, `"private":9007199254740993`)
			assert.JSONEq(t, `{"allow_service_tier":false,"disable_store":true,"plugin_config":{"private":9007199254740993}}`, read(1).OtherSettings)
			assert.JSONEq(t, `{"allow_speed":true,"claude_beta_query":true}`, read(2).OtherSettings)
			assert.False(t, flagsRequest(flagsEdit).Success, "stale settings snapshot")
			cfg := model.ChannelMonitorConfig{ChannelId: 1, Enabled: true, Stream: true, IntervalSeconds: 300, JitterSeconds: 30, Remark: "keep", BodyMode: "merge", BodyJson: `{"sample":"private"}`}
			require.NoError(t, cfg.SetHeaders([]model.ChannelMonitorHeader{{Key: "X-Trace", Value: "private"}}))
			require.NoError(t, cfg.SetMonitoredModels([]string{"a"}))
			require.NoError(t, model.UpsertChannelMonitorConfig(&cfg))
			var monitorDetails struct {
				Data []struct {
					Version string `json:"version"`
					Monitor *struct {
						Version string `json:"version"`
						Enabled bool   `json:"enabled"`
					} `json:"monitor"`
				} `json:"data"`
			}
			modelManagementRequest(t, GetChannelEditDetails, http.MethodPost, "/api/channel/batch/details", gin.H{"ids": []int{1, 2}}, &monitorDetails)
			require.Len(t, monitorDetails.Data, 2)
			firstRow, secondRow := monitorDetails.Data[0], monitorDetails.Data[1]
			require.NotNil(t, firstRow.Monitor)
			assert.True(t, firstRow.Monitor.Enabled)
			assert.Nil(t, secondRow.Monitor)
			require.NotEmpty(t, firstRow.Monitor.Version)
			firstMonitor := gin.H{"version": firstRow.Monitor.Version, "enabled": false, "jitter_seconds": 0}
			secondMonitor := gin.H{"enabled": true, "monitored_models": []string{"unavailable"}, "endpoint_type": "embeddings", "stream": true}
			monitorEdit := gin.H{"preview": true, "channels": []gin.H{
				{"id": 1, "version": firstRow.Version, "monitor": firstMonitor},
				{"id": 2, "version": secondRow.Version, "monitor": secondMonitor},
			}}
			assert.False(t, flagsRequest(monitorEdit).Success, "cannot enable monitoring without a matching model")
			secondMonitor["monitored_models"] = []string{"new", "unavailable"}
			secondMonitor["managed_policy"] = gin.H{"ban": gin.H{"enabled": true, "confirm_count": 0}}
			assert.False(t, flagsRequest(monitorEdit).Success, "invalid channel policy must fail preview")
			for _, start := range []string{"", "24:00", "07:00"} {
				secondMonitor["managed_policy"] = gin.H{"curfew": gin.H{"enabled": true, "start": start, "end": "07:00"}}
				assert.False(t, flagsRequest(monitorEdit).Success, "invalid curfew must fail preview")
			}
			secondMonitor["managed_policy"] = gin.H{
				"ban": gin.H{"enabled": true, "confirm_count": 4}, "speed": gin.H{"enabled": false},
				"curfew": gin.H{"enabled": true, "start": "23:00", "end": "07:00"},
			}
			secondMonitor["headers"] = []gin.H{{"key": "Host", "value": "invalid"}}
			assert.False(t, flagsRequest(monitorEdit).Success)
			delete(secondMonitor, "headers")
			monitorPreview := flagsRequest(monitorEdit)
			require.True(t, monitorPreview.Success, monitorPreview.Message)
			require.Len(t, monitorPreview.Data.Changes, 2)
			assert.Equal(t, []string{"monitor"}, monitorPreview.Data.Changes[0].Fields)
			var count int64
			require.NoError(t, db.Model(&model.ChannelMonitorConfig{}).Count(&count).Error)
			assert.EqualValues(t, 1, count)
			monitorEdit["preview"], monitorEdit["revision"] = false, monitorPreview.Data.Revision
			require.NoError(t, db.Model(&cfg).Update("interval_seconds", 99).Error)
			assert.False(t, flagsRequest(monitorEdit).Success, "concurrent monitor change")
			require.NoError(t, db.Model(&cfg).Updates(map[string]any{"interval_seconds": 300, "last_checked_at": 123, "next_check_at": 456}).Error)
			result := flagsRequest(monitorEdit)
			require.True(t, result.Success, result.Message)
			updated, err := model.GetChannelMonitorConfig(1)
			require.NoError(t, err)
			require.NotNil(t, updated)
			assert.False(t, updated.Enabled)
			assert.Zero(t, updated.JitterSeconds)
			assert.EqualValues(t, 123, updated.LastCheckedAt)
			assert.Equal(t, cfg.Remark, updated.Remark)
			assert.Equal(t, cfg.BodyJson, updated.BodyJson)
			assert.Equal(t, cfg.GetHeaders(), updated.GetHeaders())
			created, err := model.GetChannelMonitorConfig(2)
			require.NoError(t, err)
			require.NotNil(t, created)
			assert.True(t, created.Enabled)
			assert.False(t, created.Stream)
			assert.Equal(t, []string{"new"}, created.GetMonitoredModels())
			policy := created.EffectiveManagedPolicy()
			assert.True(t, policy.BanEnabled)
			assert.Equal(t, 4, policy.ConfirmCount)
			assert.False(t, policy.SpeedEnabled)
			assert.Equal(t, &model.ChannelCurfewPolicy{Enabled: true, Start: "23:00", End: "07:00"}, created.PolicySnapshot().Curfew)
			for _, hour := range []int{22, 23, 0, 6, 7} {
				now := time.Date(2030, 1, 1, hour, 0, 0, 0, time.Local).Unix()
				wantDue := hour == 22 || hour == 7
				assert.Equal(t, wantDue, model.HasDueChannelMonitorConfigs(now), "hour %d", hour)
				due, err := model.GetDueChannelMonitorConfigs(now)
				require.NoError(t, err)
				assert.Equal(t, wantDue, len(due) == 1, "hour %d", hour)
			}
			var unconfiguredDetails struct {
				Data []model.ChannelEditDetails `json:"data"`
			}
			modelManagementRequest(t, GetChannelEditDetails, http.MethodPost, "/api/channel/batch/details", gin.H{"ids": []int{3}}, &unconfiguredDetails)
			require.Len(t, unconfiguredDetails.Data, 1)
			require.Nil(t, unconfiguredDetails.Data[0].Monitor)
			defaultsEdit := model.ChannelBatchEdit{Preview: true, Channels: []model.ChannelRowEdit{{
				ID: 3, Version: unconfiguredDetails.Data[0].Version,
				ChannelEdits: model.ChannelEdits{Monitor: &model.ChannelMonitorEdit{
					Enabled: common.GetPointer(true), MonitoredModels: common.GetPointer([]string{"a"}),
				}},
			}}}
			defaultsPreview := request(defaultsEdit)
			require.True(t, defaultsPreview.Success, defaultsPreview.Message)
			defaultsEdit.Preview, defaultsEdit.Revision = false, defaultsPreview.Data.Revision
			require.True(t, request(defaultsEdit).Success)
			unconfiguredMonitor, err := model.GetChannelMonitorConfig(3)
			require.NoError(t, err)
			require.NotNil(t, unconfiguredMonitor)
			assert.Equal(t, model.ChannelMonitorModeDefault, unconfiguredMonitor.MonitorMode)
			assert.True(t, unconfiguredMonitor.Stream)
			assert.False(t, flagsRequest(monitorEdit).Success, "stale monitor version")

			// Make the final sync write fail after both channels and abilities changed.
			modelManagementRequest(t, GetChannelEditDetails, http.MethodPost, "/api/channel/batch/details", gin.H{"ids": []int{1, 2}}, &monitorDetails)
			rollback := model.ChannelBatchEdit{Preview: true}
			for i, row := range monitorDetails.Data {
				require.NotNil(t, row.Monitor)
				rollback.Channels = append(rollback.Channels, model.ChannelRowEdit{ID: i + 1, Version: row.Version, ChannelEdits: model.ChannelEdits{
					Priority: common.GetPointer(int64(5)), Models: &model.ChannelListEdit{Mode: "replace", Values: []string{"other"}},
					Monitor: &model.ChannelMonitorEdit{Version: row.Monitor.Version, MonitoredModels: common.GetPointer([]string{"other"})},
				}})
			}
			preview := request(rollback)
			require.True(t, preview.Success)
			rollback.Preview, rollback.Revision = false, preview.Data.Revision
			require.NoError(t, db.Migrator().DropTable(&model.SystemTask{}))
			assert.False(t, request(rollback).Success)
			rolledBack, err := model.GetChannelMonitorConfig(1)
			require.NoError(t, err)
			require.NotNil(t, rolledBack)
			assert.Equal(t, []string{"a"}, rolledBack.GetMonitoredModels())
			for _, id := range []int{1, 2} {
				ch := read(id)
				assert.Equal(t, fmt.Sprintf("a,old-%d,new", id), ch.Models)
				assert.Equal(t, map[int]int64{1: 14, 2: 8}[id], ch.GetPriority())
			}
			var after []model.Ability
			require.NoError(t, db.Where("channel_id = ?", 1).Order("model").Find(&after).Error)
			assert.Equal(t, abilities, after)
		})
	}
}

func TestBatchEditChannelsRejectsSensitiveOperationsWithoutPermission(t *testing.T) {
	for _, body := range []string{`{"channels":[{"id":1,"monitor":{"enabled":true}}]}`, `{"channels":[{"id":1,"name":"safe"},{"id":2,"key":{"mode":"replace","value":"private"}}]}`, `{"channels":[{"id":2,"type":1}]}`, `{"proxy":{"mode":"clear"}}`, `{"pass_through_body_enabled":false}`, `{"channels":[{"id":1,"field_passthrough":{"allow_speed":false}}]}`, `{"pass_through_headers":true}`, `{"param_override":{"mode":"clear"}}`, `{"header_override":{"mode":"clear"}}`} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/channel/batch", bytes.NewBufferString(body))
		BatchEditChannels(c)
		assert.Contains(t, recorder.Body.String(), "Unauthorized, insufficient privileges")
	}
}

func TestBatchEditChannelsVerifiedKeyRotation(t *testing.T) {
	user, identity := setupSecurityEnrollmentTest(t)
	db := model.DB
	require.NoError(t, db.Model(user).Update("role", common.RoleRootUser).Error)
	require.NoError(t, model.PublishUserAuthCache(user.Id))
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.SystemTask{}, &model.ChannelMonitorConfig{}))
	ch := model.Channel{Name: "single", Key: "previous", Type: constant.ChannelTypeOpenAI, Models: "model", Group: "default", BaseURL: common.GetPointer("https://upstream.test")}
	multi := model.Channel{Name: "multiple", Key: "old-a\nold-b", Type: constant.ChannelTypeOpenAI, Models: "model", Group: "default", ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyStatusList: map[int]int{1: common.ChannelStatusManuallyDisabled}}}
	require.NoError(t, db.Create(&ch).Error)
	require.NoError(t, db.Create(&multi).Error)
	details, err := model.GetChannelEditDetails([]int{ch.Id, multi.Id}, true)
	require.NoError(t, err)
	edit := model.ChannelBatchEdit{Preview: true, Channels: []model.ChannelRowEdit{
		{ID: ch.Id, Version: details[0].Version, ChannelEdits: model.ChannelEdits{Type: common.GetPointer(constant.ChannelTypeGemini), Key: &model.ChannelKeyEdit{Mode: "replace", Value: "new-private"}}},
		{ID: multi.Id, Version: details[1].Version, ChannelEdits: model.ChannelEdits{Key: &model.ChannelKeyEdit{Mode: "append", Value: "old-b\nnew-private-2"}}},
	}}
	request := func(proof string) securityEnrollmentResponse {
		t.Helper()
		body, err := common.Marshal(edit)
		require.NoError(t, err)
		response := securityEnrollmentRequest(http.MethodPut, "/api/channel/batch", string(body), proof, identity, func(c *gin.Context) { c.Set("role", common.RoleRootUser); BatchEditChannels(c) })
		require.NotContains(t, response.Body.String(), "new-private")
		require.NotContains(t, response.Body.String(), "old-b")
		var out securityEnrollmentResponse
		require.NoError(t, common.Unmarshal(response.Body.Bytes(), &out))
		return out
	}
	for _, invalid := range []int{-1, constant.ChannelTypeTaskPlugin, constant.ChannelTypeAws, constant.ChannelTypeCodex} {
		edit.Channels[0].Type = &invalid
		assert.False(t, request("").Success)
	}
	edit.Channels[0].Type = common.GetPointer(constant.ChannelTypeGemini)
	preview := request("")
	require.True(t, preview.Success, preview.Message)
	var data model.ChannelEditResult
	require.NoError(t, common.Unmarshal(preview.Data, &data))
	require.Len(t, data.Changes, 2)
	edit.Preview = false
	edit.Revision = data.Revision
	assert.False(t, request("").Success)
	op := service.VerificationOperation{Scope: service.VerificationScopeChannelBatchWrite, Context: []byte(fmt.Sprintf(`{"revision":"%s"}`, data.Revision))}
	proof, err := service.VerifySecurityInput(identity, service.VerificationInput{Method: "password", Scope: op.Scope, Context: op.Context, Password: "enrollment-password"})
	require.NoError(t, err)
	edit.Revision = common.GenerateHMAC("different operation")
	assert.False(t, request(proof.ProofToken).Success)
	edit.Revision = data.Revision
	saved := request(proof.ProofToken)
	require.True(t, saved.Success, saved.Message)
	assert.False(t, request(proof.ProofToken).Success)
	var got model.Channel
	require.NoError(t, db.First(&got, ch.Id).Error)
	assert.Equal(t, "new-private", got.Key)
	assert.Equal(t, constant.ChannelTypeGemini, got.Type)
	var changed model.Channel
	require.NoError(t, db.First(&changed, multi.Id).Error)
	assert.Equal(t, "old-a\nold-b\nnew-private-2", changed.Key)
	assert.Equal(t, 3, changed.ChannelInfo.MultiKeySize)
	assert.Equal(t, common.ChannelStatusManuallyDisabled, changed.ChannelInfo.MultiKeyStatusList[1])
	var logs []model.AuditLog
	require.NoError(t, model.LOG_DB.Find(&logs).Error)
	require.NotEmpty(t, logs)
	payload, err := common.Marshal(logs)
	require.NoError(t, err)
	assert.NotContains(t, string(payload), "new-private")
	assert.NotContains(t, string(payload), proof.ProofToken)
}
