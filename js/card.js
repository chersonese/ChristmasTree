// URL 片段只在浏览器内解析，兼容早期的 ?to=… 链接。
function initCards(capture) {
  const byId = id => document.getElementById(id);
  const dialog = byId('studio');
  const to = byId('recipient');
  const message = byId('message');
  const format = byId('format');
  const feedback = byId('feedback');
  const site = byId('site');
  const fallback = byId('linkFallback');
  const dedication = byId('dedication');
  const proof = byId('proof');
  const scene = document.createElement('canvas');
  const sizes = { landscape: [1920, 1080], portrait: [1440, 1920], wallpaper: [1440, 2560] };
  const local = location.protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const note = local ? '本地预览可直接保存图片。复制链接需要已部署的网址。' : '链接包含名字和祝福，拿到链接的人都可以阅读。';
  let session;

  function readURL() {
    const hash = new URLSearchParams(location.hash.slice(1));
    const query = new URLSearchParams(location.search);
    const hasCard = hash.has('to') || hash.has('msg');
    function read(field, key) {
      const value = (hasCard ? hash : query).get(key) ?? '';
      field.value = value.slice(0, field.maxLength).replace(/[\uD800-\uDBFF]$/, '').trim();
    }
    read(to, 'to');
    read(message, 'msg');
  }

  function lines() {
    return [to.value.trim() && 'To ' + to.value.trim(), message.value.trim()].filter(Boolean);
  }

  function fitText() {
    for (const span of dedication.children) {
      span.style.transform = 'scale(' + Math.min(1, innerWidth * 0.92 / span.offsetWidth) + ')';
    }
  }

  function display() {
    readURL();
    dedication.replaceChildren();
    for (const text of lines()) {
      const span = document.createElement('span');
      span.textContent = text;
      dedication.append(span);
    }
    document.body.classList.toggle('personal', !!dedication.childElementCount);
    fitText();
  }

  function cardURL(base) {
    const url = new URL(base);
    const hash = new URLSearchParams();
    for (const [key, field] of [['to', to], ['msg', message]]) {
      url.searchParams.delete(key);
      if (field.value.trim()) hash.set(key, field.value.trim());
    }
    url.searchParams.delete('t');
    url.hash = hash.toString();
    return url.href;
  }

  // 同一张底图只渲染一次，输入文字时仅更新落款。
  function paint() {
    const g = proof.getContext('2d');
    const { width: w, height: h } = proof;
    const unit = Math.min(w, h);
    g.drawImage(scene, 0, 0);
    const shade = g.createLinearGradient(0, h * 0.77, 0, h);
    shade.addColorStop(0, 'transparent');
    shade.addColorStop(1, 'rgba(10,4,34,.72)');
    g.fillStyle = shade;
    g.fillRect(0, h * 0.77, w, h * 0.23);
    g.textAlign = 'center';
    g.fillStyle = '#fff0fb';
    g.shadowColor = '#e28be6aa';
    g.shadowBlur = unit * 0.016;
    const text = lines();
    g.font = (w > h ? 0.084 : 0.105) * unit + 'px "Pinyon Script", cursive';
    g.fillText('Merry Christmas', w / 2, h * (text.length ? 0.884 : 0.91), w * 0.83);
    g.shadowBlur = 0;
    g.fillStyle = '#f8dff4';
    text.forEach((line, i) => {
      const size = unit * (w > h ? 0.026 : 0.033);
      g.font = size + 'px Georgia, serif';
      const scale = Math.min(1, w * 0.88 / g.measureText(line).width);
      g.font = size * scale + 'px Georgia, serif';
      g.fillText(line, w / 2, h * (0.93 + i * 0.037));
    });
  }

  function render() {
    const [w, h] = sizes[format.value];
    proof.width = w;
    proof.height = h;
    session.render(scene, w, h);
    paint();
  }

  function resetNote() {
    fallback.hidden = true;
    feedback.textContent = note;
  }

  byId('compose').onclick = () => {
    readURL();
    dialog.returnValue = '';
    byId('siteField').hidden = !local;
    resetNote();
    session = capture();
    dialog.showModal();
    render();
    document.fonts.load('100px "Pinyon Script"').then(() => { if (dialog.open) paint(); });
  };
  byId('dismiss').onclick = () => dialog.close('cancel');
  dialog.oninput = () => { resetNote(); paint(); };
  format.onchange = render;
  dialog.onclose = () => {
    if (dialog.returnValue === 'apply') {
      const href = cardURL(location.href);
      if (href !== location.href) {
        try {
          history.replaceState(history.state, '', href);
        } catch {
          // 部分浏览器只允许本地文件更新片段，空值也要覆盖旧查询参数。
          location.hash = new URL(href).hash || 'to=';
        }
      }
      display();
    }
    session.finish();
    scene.width = proof.width = 1;
    session = null;
  };

  byId('copyLink').onclick = async () => {
    let href;
    try {
      href = cardURL(local ? site.value.trim() : location.href);
      const address = new URL(href);
      if (!['https:', 'http:'].includes(address.protocol) || address.username || address.password) {
        throw new Error();
      }
    } catch {
      feedback.textContent = '请填写以 https:// 或 http:// 开头的网页地址。';
      site.focus();
      return;
    }
    try {
      await navigator.clipboard.writeText(href);
      feedback.textContent = '链接已复制，打开即可看到专属祝福。';
    } catch {
      fallback.value = href;
      fallback.hidden = false;
      fallback.select();
      feedback.textContent = '请手动复制下方链接。';
    }
  };

  byId('saveImage').onclick = async () => {
    await document.fonts.ready;
    if (!dialog.open) return;
    paint();
    const name = 'Christmas-' + proof.width + 'x' + proof.height + '.png';
    proof.toBlob(blob => {
      if (!blob) {
        feedback.textContent = '图片生成失败，请换一个尺寸重试。';
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    });
  };
  window.addEventListener('hashchange', display);
  window.addEventListener('resize', fitText);
  display();
}
