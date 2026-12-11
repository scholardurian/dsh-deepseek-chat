/**
 * 官网侧的截图入口。
 *
 * CHAT 的输入框在独立 document（chat.deepseek.com）里，宿主的槽位挂不进去，所以沿用
 * 插件已有的「注入脚本 + console 通道」桥：
 *   注入按钮 ──点击──▶ console.log('dsh-chat-shot:capture')
 *        ──▶ 宿主（web-surface）收到标记，调自己的截图路由
 *        ──▶ 拿到 PNG 后用 executeScript 注入一段投递脚本
 *        ──▶ 官网输入框收到一次真实 paste/drop，图片进入官网附件链路
 *
 * 这条通道只传一个固定标记和一张自己截的图，不读网页数据、不碰登录信息。
 */

export const WEBSITE_SCREENSHOT_MARKER = 'dsh-chat-shot:'

export type WebsiteScreenshotAction = 'capture'

/** 序列化进官网页面：在「深度思考」左侧插一个「+」按钮，点开后弹出截图菜单项。 */
export function websiteScreenshotScript(): string {
  return `(() => { try {
  const marker = ${JSON.stringify(WEBSITE_SCREENSHOT_MARKER)};
  if (document.getElementById('dsh-chat-shot-btn')) return true;

  const PLUS_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  const CAMERA_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 5.5A1.5 1.5 0 0 1 3.5 4h1.2l.6-1h5.4l.6 1h1.2A1.5 1.5 0 0 1 14 5.5v6A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-6Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><circle cx="8" cy="8.6" r="2.4" stroke="currentColor" stroke-width="1.2"/></svg>';

  /** 找某个文字对应的可见元素（面积最小者）。 */
  const findText = text => {
    const nodes = document.querySelectorAll('button,div[role="button"],span,div');
    let best = null;
    let bestArea = Infinity;
    for (const node of nodes) {
      if ((node.textContent || '').trim() !== text) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) continue;
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const area = rect.width * rect.height;
      if (area < bestArea) { bestArea = area; best = node; }
    }
    return best;
  };
  const findDeepThink = () => findText('深度思考');

  /** 找「深度思考」整颗胶囊：定位同时包含「深度思考」和「智能搜索」的那一行，
   * 再取该行的直接子节点里包含「深度思考」的那个，避免插进胶囊内部。 */
  const pillAnchor = deep => {
    const smart = findText('智能搜索');
    if (smart && smart !== deep) {
      let row = deep.parentElement;
      for (let depth = 0; depth < 8 && row; depth++) {
        if (row.contains(smart)) {
          for (const child of row.children) {
            if (child.contains(deep)) return child;
          }
          break;
        }
        row = row.parentElement;
      }
    }
    // 兜底：按 button / role=button 往上找
    let el = deep;
    for (let depth = 0; depth < 6 && el; depth++) {
      if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') return el;
      el = el.parentElement;
    }
    return deep;
  };

  const button = document.createElement('button');
  button.id = 'dsh-chat-shot-btn';
  button.type = 'button';
  button.title = '截图提问';
  button.setAttribute('aria-label', '截图提问');
  button.innerHTML = PLUS_SVG;
  Object.assign(button.style, {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    width: '32px', height: '32px', padding: '0', margin: '0 8px 0 0',
    border: '1px solid rgba(0,0,0,0.10)', borderRadius: '999px', background: 'transparent',
    color: 'inherit', cursor: 'pointer', flex: '0 0 auto',
  });

  // ---- 加号弹出的菜单（容器在下面创建，这里只定义单条菜单项的构造） ----
  const makeItem = (id, svg, label, onClick) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.id = id;
    el.innerHTML = '<span style="display:inline-flex;width:18px;height:18px;align-items:center;justify-content:center;margin-right:8px;color:inherit">' + svg + '</span><span>' + label + '</span>';
    Object.assign(el.style, {
      display: 'flex', alignItems: 'center', width: '100%', padding: '8px 10px',
      border: '0', borderRadius: '8px', background: 'transparent', color: '#1f2329',
      fontSize: '14px', lineHeight: '20px', cursor: 'pointer', textAlign: 'left',
    });
    el.addEventListener('mouseenter', () => { el.style.background = 'rgba(0,0,0,0.05)'; });
    el.addEventListener('mouseleave', () => { el.style.background = 'transparent'; });
    el.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      hideMenu();
      try { onClick(); } catch {}
    });
    return el;
  };

  // ---- 官网自带的回形针上传按钮：菜单项「上传文件」替它按下一次，按钮本身保留 ----
  const CLIP_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M10.8 4.6 5.6 9.8a1.6 1.6 0 0 0 2.26 2.26l5.2-5.2a3 3 0 0 0-4.24-4.24L3.5 8.2a4.4 4.4 0 0 0 6.22 6.22" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
  /** 找官网的回形针按钮：优先 aria-label/title，退化为「输入区内最后一个无文字按钮」。
   * 只做「点击代理」——回形针本身保持原样显示，菜单项只是替它按下一次。 */
  const findClip = () => {
    const composer = document.querySelector('textarea') ? (document.querySelector('textarea').closest('form') || document.body) : document.body;
    const buttons = Array.from(composer.querySelectorAll('button')).filter(b => b.id !== 'dsh-chat-shot-btn' && !b.closest('#dsh-chat-shot-menu'));
    const byLabel = buttons.find(b => /上传|附件|文件|upload|attach|file/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '')));
    if (byLabel) return byLabel;
    // 退化路径：回形针是没有文字的按钮，且紧挨在「发送」左边；最右边那颗通常是发送，排除掉。
    const blanks = buttons
      .filter(b => !(b.textContent || '').trim())
      .filter(b => !/发送|send|submit/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '')))
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    if (blanks.length < 2) return blanks[0] || null;
    return blanks[blanks.length - 1];
  };
  // ---- 加号弹出的菜单 ----
  const menu = document.createElement('div');
  menu.id = 'dsh-chat-shot-menu';
  Object.assign(menu.style, {
    position: 'fixed', display: 'none', zIndex: '2147483000',
    minWidth: '196px', padding: '6px', borderRadius: '12px',
    background: '#fff', boxShadow: '0 8px 28px rgba(0,0,0,0.16)',
    border: '1px solid rgba(0,0,0,0.08)', fontFamily: 'inherit',
  });
  menu.appendChild(makeItem('dsh-chat-shot-item', CAMERA_SVG, '截图提问', () => {
    try { console.log(marker + 'capture'); } catch {}
  }));
  /** 唤起官网原生「上传文件」：优先直接点隐藏的 file input，退化为主人公开关模拟点击回形针。 */
  const triggerNativeUpload = () => {
    const input = Array.from(document.querySelectorAll('input[type="file"]'))
      .find(i => !i.closest('#dsh-chat-shot-menu') && !i.disabled);
    if (input) { input.click(); return; }
    const clip = findClip();
    if (!clip) return;
    const box = clip.getBoundingClientRect();
    const base = { bubbles: true, cancelable: true, view: window, button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
    try { clip.dispatchEvent(new PointerEvent('pointerdown', base)); } catch {}
    clip.dispatchEvent(new MouseEvent('mousedown', base));
    try { clip.dispatchEvent(new PointerEvent('pointerup', base)); } catch {}
    clip.dispatchEvent(new MouseEvent('mouseup', base));
    clip.click();
  };
  menu.appendChild(makeItem('dsh-chat-upload-item', CLIP_SVG, '上传文件', triggerNativeUpload));
  document.body.appendChild(menu);

  const hideMenu = () => { menu.style.display = 'none'; };
  const showMenu = () => {
    const rect = button.getBoundingClientRect();
    menu.style.display = 'block';
    menu.style.left = Math.max(8, rect.left) + 'px';
    const top = rect.top - menu.offsetHeight - 8;
    menu.style.top = (top > 8 ? top : rect.bottom + 8) + 'px';
  };
  button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    if (menu.style.display === 'block') hideMenu();
    else showMenu();
  });
  document.addEventListener('mousedown', event => {
    if (menu.style.display !== 'block') return;
    if (menu.contains(event.target) || button.contains(event.target)) return;
    hideMenu();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') hideMenu();
  }, true);

  /** 归位：插在整颗「深度思考」胶囊的左边（不是文字左边），找不到就退化成吸底浮标。 */
  const place = () => {
    const deep = findDeepThink();
    if (!deep) return false;
    const anchor = pillAnchor(deep);
    const parent = anchor.parentElement;
    if (!parent) return false;
    if (button.parentElement !== parent || button.nextElementSibling !== anchor) {
      parent.insertBefore(button, anchor);
    }
    const rect = anchor.getBoundingClientRect();
    const side = Math.round(Math.min(40, Math.max(26, rect.height || 32)));
    // 外观跟旁边的胶囊保持一致（背景/圆角/字号），看起来像官网自带的按钮。
    try {
      const cs = getComputedStyle(anchor);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') button.style.background = cs.backgroundColor;
      if (cs.borderRadius) button.style.borderRadius = cs.borderRadius;
      if (cs.borderColor) button.style.borderColor = cs.borderColor;
    } catch {}
    button.style.width = side + 'px';
    button.style.height = side + 'px';
    Object.assign(button.style, { position: '', right: '', bottom: '', zIndex: '' });
    // 只有真正落到工具条里才显示：先隐藏再定位，避免"先跳出浮标再跳回工具条"的闪烁。
    if (button.style.visibility !== 'visible') button.style.visibility = 'visible';
    return true;
  };

  // 先挂进文档但保持隐藏，等锚点出现的那一帧再显示。
  button.style.visibility = 'hidden';
  document.body.appendChild(button);

  const FALLBACK_AFTER_MS = 10000;
  const anchored = place();
  const fallbackAt = anchored ? 0 : Date.now() + FALLBACK_AFTER_MS;
  /** 真的找不到工具条时（官网改版）才退化成吸底浮标。 */
  const showFloating = () => {
    if (button.parentElement === document.body && button.style.visibility === 'visible') return;
    document.body.appendChild(button);
    Object.assign(button.style, { position: 'fixed', right: '96px', bottom: '24px', zIndex: '2147483000', background: 'rgba(0,0,0,0.06)', visibility: 'visible' });
  };

  // 打开会话、切换思考模式、AI 回复流式刷新都会让官网上重渲染工具条，把注入节点冲掉。
  // 用 MutationObserver + requestAnimationFrame 合帧补回：节点被替换后在同一帧内插回去，
  // 肉眼看不到"先没按钮再出现"的空档。
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      try {
        if (place()) return;
        if (fallbackAt && Date.now() > fallbackAt) showFloating();
      } catch {}
    });
  };
  const observer = new MutationObserver(schedule);
  try { observer.observe(document.body, { childList: true, subtree: true }); } catch {}
  // 兜底：个别情况（节点被移动但没触发 childList）靠低频巡检。
  const timer = setInterval(schedule, 4000);
  setTimeout(() => { clearInterval(timer); try { observer.disconnect(); } catch {} }, 600000);
  return true;
  } catch (error) { try { console.warn(marker + 'error: ' + ((error && error.message) || error)); } catch {} return false; } })()`
}

/** 只认这一个固定标记，其余 console 输出一律忽略。 */
export function parseWebsiteScreenshotMessage(value: unknown): WebsiteScreenshotAction | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed.startsWith(WEBSITE_SCREENSHOT_MARKER)) return null
  const action = trimmed.slice(WEBSITE_SCREENSHOT_MARKER.length)
  return action === 'capture' ? 'capture' : null
}

/** 把截图投递进官网输入框：先用 paste（多数聊天页据此收剪贴板文件），再用 drop 兜底。 */
export function websiteScreenshotDeliveryScript(dataUrl: string, name: string): string {
  const comma = dataUrl.indexOf(',')
  const base64 = comma < 0 ? '' : dataUrl.slice(comma + 1)
  const mediaType = (comma < 0 ? 'image/png' : (dataUrl.slice(0, comma).match(/^data:([^;]+)/) || [, 'image/png'])[1]) as string
  return `(() => {
  const base64 = ${JSON.stringify(base64)};
  const name = ${JSON.stringify(name)};
  const type = ${JSON.stringify(mediaType)};
  const target = document.querySelector('textarea') || document.querySelector('[contenteditable="true"]');
  if (!target) return 'no-editor';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  const file = new File([bytes], name, { type });
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(file);
  try { target.focus(); } catch {}
  // 官网输入框附近挂一个短时观察器：只要 paste 触发的 DOM 变化里出现图片/附件节点，
  // 就认为已经收下，绝不再补 drop —— 否则官网会同时收下 paste 与 drop，变成两张重复图。
  const box = target.closest('form') || target.closest('[class*="input"]') || target.parentElement?.parentElement || document.body;
  let accepted = false;
  const looksLikeAttachment = (node) => {
    if (!(node instanceof Element)) return false;
    if (node.tagName === 'IMG') return true;
    if (node.querySelector && node.querySelector('img')) return true;
    const cls = typeof node.className === 'string' ? node.className : ''
    return /attach|upload|image|thumb|preview/i.test(cls)
  }
  const observer = typeof MutationObserver === 'function' ? new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (looksLikeAttachment(node)) { accepted = true; return }
      }
    }
  }) : null
  try { observer?.observe(document.body, { childList: true, subtree: true }) } catch {}
  try {
    const paste = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dataTransfer });
    target.dispatchEvent(paste);
  } catch {}
  setTimeout(() => {
    try { observer?.disconnect() } catch {}
    if (accepted) return;
    for (const kind of ['dragenter', 'dragover', 'drop']) {
      try {
        target.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer }));
      } catch {}
    }
  }, 1500);
  return 'ok';
})()`
}