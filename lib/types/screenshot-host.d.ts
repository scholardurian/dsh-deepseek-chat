/**
 * 截图提问 · 宿主半边（并入 dsh-deepseek-chat）
 *
 * 从独立插件 dsh-plugin-screenshot-ask 移植：一条 webServer 精确路由，把「屏幕」
 * 变成页面能用的 PNG。
 *   POST /api/dsh-chat/screenshot/region   圈选（隐藏 DSH → 静帧 → 拖框 → 裁切）
 *
 * 为什么仍走常驻子进程：每次 execFile 一个新 PowerShell 要 2.4 s（.NET/WPF 冷启动），
 * 常驻后同样的事 ~0.3 s。协议仍是 stdin/stdout 一行 JSON，靠 id 配对。
 */
import type { Context } from '@deepseek-ai/cordis';
export declare const SCREENSHOT_REGION_ROUTE = "/api/dsh-chat/screenshot/region";
/** 把一次截图登记为插件宿主的一份能力，供 client 半边 fetch。 */
export declare function registerScreenshotHost(ctx: Context): void;
