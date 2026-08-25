package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

func GetAllProxyPools(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	proxies, total, err := model.GetAllProxyPools(c.Query("keyword"), pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(proxies)
	common.ApiSuccess(c, pageInfo)
}

func GetProxyPool(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	proxy, err := model.GetProxyPoolById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, proxy)
}

// GetProxyPoolChannels 返回引用该代理的渠道，供代理池列表展开查看。
func GetProxyPoolChannels(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	channels, err := model.GetChannelsByProxyId(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, channels)
}

func AddProxyPool(c *gin.Context) {
	proxy := model.ProxyPool{}
	if err := c.ShouldBindJSON(&proxy); err != nil {
		common.ApiError(c, err)
		return
	}
	proxy.Id = 0
	if err := proxy.Insert(); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "proxy_pool.create", map[string]interface{}{
		"id":   proxy.Id,
		"name": proxy.Name,
	})
	common.ApiSuccess(c, proxy)
}

func UpdateProxyPool(c *gin.Context) {
	proxy := model.ProxyPool{}
	if err := c.ShouldBindJSON(&proxy); err != nil {
		common.ApiError(c, err)
		return
	}
	previousURL, err := proxy.Update()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// HTTP client 缓存按代理 URL 做键，地址变了要把旧连接连同旧凭据一起丢弃。
	if previousURL != proxy.URL {
		service.InvalidateProxyClient(previousURL)
	}
	recordManageAudit(c, "proxy_pool.update", map[string]interface{}{
		"id":   proxy.Id,
		"name": proxy.Name,
	})
	common.ApiSuccess(c, proxy)
}

func DeleteProxyPool(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	deletedURL, channelCount, err := model.DeleteProxyPool(id)
	if err != nil {
		// 仍被渠道引用时拒绝删除：引用悬空会让渠道静默直连，把真实出口 IP 暴露给
		// 上游。把占用数量回传给前端，便于直接跳转到这些渠道。
		if channelCount > 0 {
			c.JSON(http.StatusOK, gin.H{
				"success":       false,
				"message":       err.Error(),
				"channel_count": channelCount,
			})
			return
		}
		common.ApiError(c, err)
		return
	}
	service.InvalidateProxyClient(deletedURL)
	recordManageAudit(c, "proxy_pool.delete", map[string]interface{}{
		"id": id,
	})
	common.ApiSuccess(c, nil)
}
