package model

import (
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

// ProxyPool 保存可复用的出站代理地址，供渠道通过 Channel.ProxyId 引用。
//
// Status 仅用于管理端展示，不参与运行时解析：被标记为禁用的代理依然会被引用它的
// 渠道正常使用。因此删除是唯一能让引用悬空的途径，DeleteProxyPool 会拒绝删除仍被
// 引用的代理，从而保证 Channel.ProxyId > 0 时总能解析到真实地址。
type ProxyPool struct {
	Id          int            `json:"id"`
	Name        string         `json:"name" gorm:"size:64;not null;uniqueIndex:uk_proxy_pool_name,where:deleted_at IS NULL"`
	URL         string         `json:"url" gorm:"column:url;type:varchar(512);not null"`
	Status      int            `json:"status" gorm:"default:1"`
	Tag         string         `json:"tag,omitempty" gorm:"type:varchar(64);index"`
	Remark      string         `json:"remark,omitempty" gorm:"type:varchar(255)"`
	CreatedTime int64          `json:"created_time" gorm:"bigint"`
	UpdatedTime int64          `json:"updated_time" gorm:"bigint"`
	DeletedAt   gorm.DeletedAt `json:"-" gorm:"index"`

	// ChannelCount 由列表接口聚合填充，不落库。
	ChannelCount int `json:"channel_count" gorm:"-"`
}

const (
	ProxyPoolStatusEnabled  = 1
	ProxyPoolStatusDisabled = 2
)

// proxyPoolSnapshot 是 id -> 规范化代理 URL 的写时复制快照。
//
// 转发热路径每个请求都可能读它，所以读端只做一次原子指针加载加一次 map 索引，
// 不取互斥锁——避免在共享的 RWMutex readerCount 上产生 cache line 争用。
// 写端在代理池增删改和周期性同步时整体替换 map。
var proxyPoolSnapshot atomic.Pointer[map[int]string]

// proxyPoolRefreshing 保证快照未命中时最多只有一次并发的补偿刷新在跑。
var proxyPoolRefreshing atomic.Bool

// ResolvePoolProxy 返回代理池中该 ID 对应的代理地址。
//
// 命中快照是常态，只有一次原子加载加一次 map 索引。未命中通常意味着本节点的快照
// 还没同步到另一节点刚创建的代理，此时回退查一次库并触发异步刷新，使其自愈；
// 连库里也查不到才是真正的悬空引用，会打印告警——因为返回空串会让渠道静默直连，
// 把真实出口 IP 暴露给上游。渠道保存时会校验 ProxyId 存在，删除时会拒绝仍被引用
// 的代理，所以悬空引用只可能来自绕过应用层的数据库改动。
func ResolvePoolProxy(id int) string {
	if id <= 0 {
		return ""
	}
	if snapshot := proxyPoolSnapshot.Load(); snapshot != nil {
		if proxyURL, ok := (*snapshot)[id]; ok {
			return proxyURL
		}
	}

	proxy := &ProxyPool{}
	if err := DB.Select("id", "url").First(proxy, "id = ?", id).Error; err != nil {
		common.SysError(fmt.Sprintf("channel references a missing proxy pool entry, falling back to a direct connection: proxy_id=%d, error=%v", id, err))
		return ""
	}
	if proxyPoolRefreshing.CompareAndSwap(false, true) {
		go func() {
			defer proxyPoolRefreshing.Store(false)
			InitProxyPoolCache()
		}()
	}
	return proxy.URL
}

// InitProxyPoolCache 重建代理池快照。
func InitProxyPoolCache() {
	var proxies []*ProxyPool
	if err := DB.Model(&ProxyPool{}).Select("id", "url").Find(&proxies).Error; err != nil {
		common.SysError(fmt.Sprintf("failed to load proxy pool cache: %v", err))
		return
	}
	snapshot := make(map[int]string, len(proxies))
	for _, proxy := range proxies {
		snapshot[proxy.Id] = proxy.URL
	}
	proxyPoolSnapshot.Store(&snapshot)
}

// SyncProxyPoolCache 周期性重载代理池快照，让其他节点上的改动传播过来。
// 与 SyncOptions 一样无条件启动，因为代理解析在关闭内存缓存时同样要工作。
func SyncProxyPoolCache(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		InitProxyPoolCache()
	}
}

// ProxyPoolExists 供渠道保存时校验引用有效性。
func ProxyPoolExists(id int) (bool, error) {
	if id <= 0 {
		return false, nil
	}
	if snapshot := proxyPoolSnapshot.Load(); snapshot != nil {
		if _, ok := (*snapshot)[id]; ok {
			return true, nil
		}
	}
	var count int64
	err := DB.Model(&ProxyPool{}).Where("id = ?", id).Count(&count).Error
	return count > 0, err
}

func normalizeProxyPoolFields(proxy *ProxyPool) error {
	proxy.Name = strings.TrimSpace(proxy.Name)
	proxy.Tag = strings.TrimSpace(proxy.Tag)
	proxy.Remark = strings.TrimSpace(proxy.Remark)
	if proxy.Name == "" {
		return fmt.Errorf("proxy name is required")
	}
	if len([]rune(proxy.Name)) > 64 {
		return fmt.Errorf("proxy name must not exceed 64 characters")
	}
	if len([]rune(proxy.Remark)) > 255 {
		return fmt.Errorf("proxy remark must not exceed 255 characters")
	}
	parsedURL, err := common.ParseProxyURLStrict(proxy.URL)
	if err != nil {
		return err
	}
	if parsedURL == nil {
		return fmt.Errorf("proxy url is required")
	}
	proxy.URL = parsedURL.String()
	if proxy.Status != ProxyPoolStatusDisabled {
		proxy.Status = ProxyPoolStatusEnabled
	}
	return nil
}

func IsProxyPoolNameDuplicated(id int, name string) (bool, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return false, nil
	}
	var count int64
	err := DB.Model(&ProxyPool{}).Where("name = ? AND id <> ?", name, id).Count(&count).Error
	return count > 0, err
}

func (proxy *ProxyPool) Insert() error {
	if err := normalizeProxyPoolFields(proxy); err != nil {
		return err
	}
	duplicated, err := IsProxyPoolNameDuplicated(0, proxy.Name)
	if err != nil {
		return err
	}
	if duplicated {
		return fmt.Errorf("proxy name already exists: %s", proxy.Name)
	}
	now := common.GetTimestamp()
	proxy.CreatedTime = now
	proxy.UpdatedTime = now
	if err := DB.Create(proxy).Error; err != nil {
		return err
	}
	InitProxyPoolCache()
	return nil
}

// Update 覆盖名称、地址、状态、标签和备注，并返回更新前的地址，供调用方失效
// 按代理 URL 做键的 HTTP client 缓存。
func (proxy *ProxyPool) Update() (previousURL string, err error) {
	if proxy.Id <= 0 {
		return "", fmt.Errorf("proxy id is required")
	}
	if err = normalizeProxyPoolFields(proxy); err != nil {
		return "", err
	}
	duplicated, err := IsProxyPoolNameDuplicated(proxy.Id, proxy.Name)
	if err != nil {
		return "", err
	}
	if duplicated {
		return "", fmt.Errorf("proxy name already exists: %s", proxy.Name)
	}
	existing, err := GetProxyPoolById(proxy.Id)
	if err != nil {
		return "", err
	}
	proxy.CreatedTime = existing.CreatedTime
	proxy.UpdatedTime = common.GetTimestamp()
	err = DB.Model(&ProxyPool{}).Where("id = ?", proxy.Id).Updates(map[string]interface{}{
		"name":         proxy.Name,
		"url":          proxy.URL,
		"status":       proxy.Status,
		"tag":          proxy.Tag,
		"remark":       proxy.Remark,
		"updated_time": proxy.UpdatedTime,
	}).Error
	if err != nil {
		return "", err
	}
	InitProxyPoolCache()
	return existing.URL, nil
}

func GetProxyPoolById(id int) (*ProxyPool, error) {
	if id <= 0 {
		return nil, fmt.Errorf("proxy id is required")
	}
	proxy := &ProxyPool{}
	if err := DB.First(proxy, "id = ?", id).Error; err != nil {
		return nil, err
	}
	return proxy, nil
}

// DeleteProxyPool 拒绝删除仍被渠道引用的代理，避免引用悬空后渠道静默直连。
// 返回被删除代理的地址，供调用方失效 HTTP client 缓存。
func DeleteProxyPool(id int) (deletedURL string, channelCount int64, err error) {
	proxy, err := GetProxyPoolById(id)
	if err != nil {
		return "", 0, err
	}
	channelCount, err = CountChannelsByProxyId(id)
	if err != nil {
		return "", 0, err
	}
	if channelCount > 0 {
		return "", channelCount, fmt.Errorf("proxy is still used by %d channel(s)", channelCount)
	}
	if err = DB.Delete(&ProxyPool{}, id).Error; err != nil {
		return "", 0, err
	}
	InitProxyPoolCache()
	return proxy.URL, 0, nil
}

func GetAllProxyPools(keyword string, startIdx int, num int) ([]*ProxyPool, int64, error) {
	query := DB.Model(&ProxyPool{})
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		pattern := "%" + keyword + "%"
		query = query.Where("name LIKE ? OR url LIKE ? OR tag LIKE ? OR remark LIKE ?", pattern, pattern, pattern, pattern)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var proxies []*ProxyPool
	err := query.Order("id DESC").Limit(num).Offset(startIdx).Find(&proxies).Error
	if err != nil {
		return nil, 0, err
	}
	if err := attachProxyPoolChannelCounts(proxies); err != nil {
		return nil, 0, err
	}
	return proxies, total, nil
}

// attachProxyPoolChannelCounts 用一次分组聚合填充引用渠道数，避免逐行查询。
func attachProxyPoolChannelCounts(proxies []*ProxyPool) error {
	if len(proxies) == 0 {
		return nil
	}
	ids := make([]int, 0, len(proxies))
	for _, proxy := range proxies {
		ids = append(ids, proxy.Id)
	}

	type proxyChannelCount struct {
		ProxyId int   `gorm:"column:proxy_id"`
		Total   int64 `gorm:"column:total"`
	}
	var rows []proxyChannelCount
	err := DB.Model(&Channel{}).
		Select("proxy_id, count(*) as total").
		Where("proxy_id IN ?", ids).
		Group("proxy_id").
		Scan(&rows).Error
	if err != nil {
		return err
	}

	counts := make(map[int]int64, len(rows))
	for _, row := range rows {
		counts[row.ProxyId] = row.Total
	}
	for _, proxy := range proxies {
		proxy.ChannelCount = int(counts[proxy.Id])
	}
	return nil
}

func CountChannelsByProxyId(proxyId int) (int64, error) {
	if proxyId <= 0 {
		return 0, nil
	}
	var count int64
	err := DB.Model(&Channel{}).Where("proxy_id = ?", proxyId).Count(&count).Error
	return count, err
}

// ProxyPoolChannel 是代理引用渠道列表的精简投影。
type ProxyPoolChannel struct {
	Id     int    `json:"id"`
	Name   string `json:"name"`
	Type   int    `json:"type"`
	Status int    `json:"status"`
}

func GetChannelsByProxyId(proxyId int) ([]*ProxyPoolChannel, error) {
	if proxyId <= 0 {
		return nil, fmt.Errorf("proxy id is required")
	}
	var channels []*ProxyPoolChannel
	err := DB.Model(&Channel{}).
		Select("id", "name", "type", "status").
		Where("proxy_id = ?", proxyId).
		Order("id DESC").
		Scan(&channels).Error
	if err != nil {
		return nil, err
	}
	return channels, nil
}
