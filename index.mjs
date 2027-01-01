import { fileURLToPath } from 'node:url'
import { Schema } from '@auto-mas/plugin-sdk/server/schema'
import { createPingService, normalizeTarget } from './probe.mjs'

const pageId = 'plugin-ping'
const serviceId = 'ping.probe'
const endpoint = '/api/plugins/ping/v1/run'

export const Config = Schema.transform(Schema.object({
  // 目标决定宿主向哪里发包，不声明 level，保持默认的 4 级。
  target: Schema.string().required().default('127.0.0.1').description('检测目标，填写域名、IPv4 或 IPv6 地址。'),
  timeoutMs: Schema.natural().min(100).max(30_000)
    .default(2000).description('单次检测超时（毫秒，含域名解析）。').level(3),
  intervalSeconds: Schema.natural().min(0).max(86_400)
    .default(0).description('自动检测间隔（秒）。填 0 时仅手动检测。').level(3),
}), config => ({ ...config, target: normalizeTarget(config.target) }), true).default({})

function json(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

function registerWebUI(scope) {
  const ui = scope.get('mas.ui')
  const service = scope.get(serviceId)
  const requireEmptyInput = input => {
    if (Object.keys(input ?? {}).length) throw new Error('Ping 检测仅使用插件配置中的目标和超时')
  }

  // 3 级（管家）可查看状态并手动检测。浏览器模块跟随所属页面的等级。
  ui.client(scope, pageId, {
    ownerPage: pageId,
    root: fileURLToPath(new URL('./client/', import.meta.url)),
    entry: 'index.mjs',
  })
  ui.scope(scope, {
    id: pageId, path: '/plugin-ping', title: 'Ping 连通性', icon: 'box', view: pageId, components: [],
  }, {
    'ping.status': input => { requireEmptyInput(input); return service.snapshot() },
  }, {
    'ping.run': input => { requireEmptyInput(input); return service.run() },
  }, { level: 3 })
  // 没有声明等级的路由只有管理员可以调用。
  ui.route(scope, endpoint, async (_request, response, input) => {
    if (Object.keys(input ?? {}).length) return json(response, 400, { error: 'Ping 检测仅使用插件配置中的目标和超时' })
    try {
      json(response, 200, await service.run())
    } catch (error) {
      if (service.active) throw error
      json(response, 503, { error: 'Ping 插件已停用' })
    }
  })
}

export default {
  name: 'auto-mas-plugin-ping',
  inject: ['mas.ui'],
  provide: [serviceId],
  apply(ctx, config) {
    const service = createPingService(config)
    const logger = ctx.logger(pageId)
    ctx.provide(serviceId, service)
    ctx.effect(() => {
      let failure = ''
      logger.info('Ping 检测已启用，目标 %s', config.target)
      const timer = config.intervalSeconds
        ? setInterval(() => {
          void service.run().then(({ lastResult }) => {
            // 反复失败时同样的原因只记一次，恢复后再记。
            const reason = lastResult.status === 'reachable' ? '' : lastResult.message
            if (reason === failure) return
            if (reason) logger.warn('自动 Ping 检测失败：%s', reason)
            else logger.info('自动 Ping 检测已恢复')
            failure = reason
          }, error => {
            if (service.active) logger.warn('自动 Ping 检测失败：%s', error.message)
          })
        }, config.intervalSeconds * 1000)
        : undefined
      timer?.unref()
      return () => {
        clearInterval(timer)
        service.close()
        logger.info('Ping 检测已停止')
      }
    })
    ctx.inject(['mas.ui', serviceId], registerWebUI)
  },
}
