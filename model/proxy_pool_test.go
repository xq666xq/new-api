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

package model

import (
	"fmt"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// newProxyPoolTestDB spins up an isolated in-memory SQLite database with the
// proxy pool and channel tables, resetting the proxy snapshot and restoring
// global DB state on cleanup.
func newProxyPoolTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB, previousLogDB := DB, LOG_DB
	previousMainType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	DB, LOG_DB = db, db
	require.NoError(t, db.AutoMigrate(&ProxyPool{}, &Channel{}, &Ability{}))
	sqlDB, err := db.DB()
	require.NoError(t, err)
	previousSnapshot := proxyPoolSnapshot.Load()
	t.Cleanup(func() {
		DB, LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMainType, previousLogType)
		proxyPoolSnapshot.Store(previousSnapshot)
		_ = sqlDB.Close()
	})
	InitProxyPoolCache()
	return db
}

// TestResolvedProxyPrefersPoolReferenceOverLiteral pins the resolution contract
// the whole feature rests on: a channel with proxy_id set routes through the
// pool address, and clearing the reference falls back to the literal in setting.
// A regression here silently sends traffic direct, leaking the real egress IP.
func TestResolvedProxyPrefersPoolReferenceOverLiteral(t *testing.T) {
	newProxyPoolTestDB(t)

	pooled := &ProxyPool{Name: "pool-a", URL: "http://10.0.0.1:8080"}
	require.NoError(t, pooled.Insert())

	channel := &Channel{}
	channel.SetSetting(dto.ChannelSettings{Proxy: "http://127.0.0.1:1080"})

	assert.Equal(t, "http://127.0.0.1:1080", channel.ResolvedProxy(),
		"without a reference the literal proxy applies")

	channel.ProxyId = common.GetPointer(pooled.Id)
	assert.Equal(t, "http://10.0.0.1:8080", channel.ResolvedProxy(),
		"the pool reference overrides the literal")
	assert.Equal(t, "http://10.0.0.1:8080", channel.GetResolvedSetting().Proxy,
		"the relay path reads the resolved address")
	assert.Equal(t, "http://127.0.0.1:1080", channel.GetSetting().Proxy,
		"GetSetting stays literal so save-time write-back cannot bake in the address")

	channel.ProxyId = common.GetPointer(0)
	assert.Equal(t, "http://127.0.0.1:1080", channel.ResolvedProxy(),
		"unbinding restores the literal proxy")
}

// TestProxyPoolUpdatePropagatesToReferencingChannels is the payoff of referencing
// by ID: editing the pool entry changes every channel's egress without touching
// the channels themselves.
func TestProxyPoolUpdatePropagatesToReferencingChannels(t *testing.T) {
	newProxyPoolTestDB(t)

	pooled := &ProxyPool{Name: "pool-a", URL: "http://10.0.0.1:8080"}
	require.NoError(t, pooled.Insert())
	channel := &Channel{ProxyId: common.GetPointer(pooled.Id)}

	pooled.URL = "socks5://10.0.0.2:1080"
	previousURL, err := pooled.Update()
	require.NoError(t, err)
	assert.Equal(t, "http://10.0.0.1:8080", previousURL,
		"the previous address is returned so the HTTP client cache can be invalidated")
	assert.Equal(t, "socks5://10.0.0.2:1080", channel.ResolvedProxy())
}

// TestDeleteProxyPoolRefusesWhileChannelsReferenceIt guards the only path that
// could leave a dangling reference. Deleting a referenced proxy would make
// ResolvePoolProxy return an empty string, which turns into a silent direct
// connection rather than a visible failure.
func TestDeleteProxyPoolRefusesWhileChannelsReferenceIt(t *testing.T) {
	db := newProxyPoolTestDB(t)

	pooled := &ProxyPool{Name: "pool-a", URL: "http://10.0.0.1:8080"}
	require.NoError(t, pooled.Insert())
	require.NoError(t, db.Create(&Channel{Name: "ch", ProxyId: common.GetPointer(pooled.Id)}).Error)

	_, channelCount, err := DeleteProxyPool(pooled.Id)
	require.Error(t, err)
	assert.Equal(t, int64(1), channelCount)
	assert.Equal(t, "http://10.0.0.1:8080", ResolvePoolProxy(pooled.Id),
		"the refused delete leaves resolution intact")

	require.NoError(t, db.Where("proxy_id = ?", pooled.Id).Delete(&Channel{}).Error)
	deletedURL, channelCount, err := DeleteProxyPool(pooled.Id)
	require.NoError(t, err)
	assert.Zero(t, channelCount)
	assert.Equal(t, "http://10.0.0.1:8080", deletedURL,
		"the deleted address is returned so the HTTP client cache can be invalidated")
	assert.Empty(t, ResolvePoolProxy(pooled.Id))
}

// TestValidateSettingsRejectsMissingProxyReference keeps save-time validation
// fail-closed: a channel may not persist a reference that cannot resolve.
func TestValidateSettingsRejectsMissingProxyReference(t *testing.T) {
	newProxyPoolTestDB(t)

	pooled := &ProxyPool{Name: "pool-a", URL: "http://10.0.0.1:8080"}
	require.NoError(t, pooled.Insert())

	valid := &Channel{ProxyId: common.GetPointer(pooled.Id)}
	require.NoError(t, valid.ValidateSettings())

	missing := &Channel{ProxyId: common.GetPointer(pooled.Id + 999)}
	err := missing.ValidateSettings()
	require.Error(t, err)
	assert.Contains(t, err.Error(), "referenced proxy does not exist")
}

// TestProxyPoolInsertNormalizesAndRejectsBadInput covers the persistence
// contract shared with channel proxies: only http/https/socks5/socks5h,
// canonicalized before storage, and unique names.
func TestProxyPoolInsertNormalizesAndRejectsBadInput(t *testing.T) {
	newProxyPoolTestDB(t)

	socks := &ProxyPool{Name: "socks", URL: "socks5://10.0.0.3"}
	require.NoError(t, socks.Insert())
	assert.Equal(t, "socks5://10.0.0.3:1080", socks.URL,
		"socks5 without a port gets the default 1080, matching runtime resolution")
	assert.Equal(t, ProxyPoolStatusEnabled, socks.Status)

	tests := []struct {
		name    string
		proxy   ProxyPool
		wantErr string
	}{
		{
			name:    "unsupported scheme",
			proxy:   ProxyPool{Name: "ftp", URL: "ftp://10.0.0.4:21"},
			wantErr: "http, https, socks5, or socks5h",
		},
		{
			name:    "missing url",
			proxy:   ProxyPool{Name: "empty", URL: "  "},
			wantErr: "proxy url is required",
		},
		{
			name:    "missing name",
			proxy:   ProxyPool{Name: " ", URL: "http://10.0.0.5:8080"},
			wantErr: "proxy name is required",
		},
		{
			name:    "duplicate name",
			proxy:   ProxyPool{Name: "socks", URL: "http://10.0.0.6:8080"},
			wantErr: "already exists",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			proxy := tt.proxy
			err := proxy.Insert()
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.wantErr)
		})
	}
}

// TestResolvePoolProxyFallsBackToDatabaseOnSnapshotMiss covers the multi-node
// window where another instance just created a proxy this node has not synced
// yet: resolution must not report a dangling reference and silently go direct.
func TestResolvePoolProxyFallsBackToDatabaseOnSnapshotMiss(t *testing.T) {
	db := newProxyPoolTestDB(t)

	require.NoError(t, db.Create(&ProxyPool{Name: "remote", URL: "http://10.0.0.9:8080"}).Error)
	var created ProxyPool
	require.NoError(t, db.First(&created, "name = ?", "remote").Error)

	emptySnapshot := make(map[int]string)
	proxyPoolSnapshot.Store(&emptySnapshot)

	assert.Equal(t, "http://10.0.0.9:8080", ResolvePoolProxy(created.Id))
	assert.Empty(t, ResolvePoolProxy(created.Id+999), "a truly missing id resolves empty")
	assert.Empty(t, ResolvePoolProxy(0))
}

// TestGetAllProxyPoolsReportsChannelUsage backs the "使用的渠道" column.
func TestGetAllProxyPoolsReportsChannelUsage(t *testing.T) {
	db := newProxyPoolTestDB(t)

	used := &ProxyPool{Name: "used", URL: "http://10.0.0.1:8080"}
	require.NoError(t, used.Insert())
	unused := &ProxyPool{Name: "unused", URL: "http://10.0.0.2:8080"}
	require.NoError(t, unused.Insert())

	require.NoError(t, db.Create(&Channel{Name: "ch-1", Type: 1, Status: 1, ProxyId: common.GetPointer(used.Id)}).Error)
	require.NoError(t, db.Create(&Channel{Name: "ch-2", Type: 1, Status: 2, ProxyId: common.GetPointer(used.Id)}).Error)
	require.NoError(t, db.Create(&Channel{Name: "ch-3", Type: 1, Status: 1}).Error)

	proxies, total, err := GetAllProxyPools("", 0, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(2), total)

	counts := make(map[string]int, len(proxies))
	for _, proxy := range proxies {
		counts[proxy.Name] = proxy.ChannelCount
	}
	assert.Equal(t, map[string]int{"used": 2, "unused": 0}, counts,
		"channels without a reference are not attributed to any proxy")

	channels, err := GetChannelsByProxyId(used.Id)
	require.NoError(t, err)
	require.Len(t, channels, 2)

	filtered, total, err := GetAllProxyPools("unus", 0, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	require.Len(t, filtered, 1)
	assert.Equal(t, "unused", filtered[0].Name)
}
