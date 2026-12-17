(() => {
  const REPO = 'eidunno777/tools-hub'
  const FALLBACK = `https://github.com/${REPO}/releases/latest`
  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => [...r.querySelectorAll(s)]
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
  const easeOut = (t) => 1 - Math.pow(1 - t, 3)

  /* Call back when an element enters or leaves the viewport */
  const watch = (el, cb, threshold = 0.4) => {
    if (!el) return
    new IntersectionObserver(([e]) => cb(e.isIntersecting), { threshold }).observe(el)
  }

  /* In-page nav: highlight the current section; dropdown on mobile */
  const links = $$('[data-nav]')
  const sel = $('#navSel')
  const sections = $$('[data-section]')
  const setNav = (id) => {
    links.forEach((a) => a.classList.toggle('on', a.dataset.nav === id))
    if (sel && sel.value !== id) sel.value = id
  }
  const navObs = new IntersectionObserver(
    (entries) => entries.forEach((e) => e.isIntersecting && setNav(e.target.id)),
    { rootMargin: '-45% 0px -50% 0px' }
  )
  sections.forEach((s) => navObs.observe(s))
  const hero = $('.hero')
  new IntersectionObserver(([e]) => e.isIntersecting && setNav('top'), { rootMargin: '-45% 0px -50% 0px' }).observe(hero)
  sel?.addEventListener('change', () => {
    const t = sel.value === 'top' ? document.body : document.getElementById(sel.value)
    t?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' })
  })

  /* Scroll reveal */
  const reveals = $$('.reveal')
  if ('IntersectionObserver' in window && !reduce) {
    const obs = new IntersectionObserver(
      (entries) => entries.forEach((e) => {
        if (e.isIntersecting) { e.target.classList.add('in'); obs.unobserve(e.target) }
      }),
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    )
    reveals.forEach((el) => obs.observe(el))
  } else {
    reveals.forEach((el) => el.classList.add('in'))
  }

  /* Segmented control: moves the thumb and marks the active button */
  const setSeg = (seg, i) => {
    seg.style.setProperty('--k', i)
    $$('button', seg).forEach((b, j) => {
      b.classList.toggle('on', i === j)
      if (b.hasAttribute('aria-selected')) b.setAttribute('aria-selected', String(i === j))
    })
  }

  /* A. Hero: apps orbit the headline on a slightly tilted ellipse sized to clear the copy.
     Back icons are small and sit behind the text; any icon that would cross the copy fades and drops behind it. */
  const orbit = $('#orbit')
  if (orbit) {
    const items = $$('.oi', orbit)
    const copy = $$('.hero h1, .hero .lede, .hero .cta > *')
    const textRect = (el) => {
      if (el.closest('.cta')) return el.getBoundingClientRect()
      const rg = document.createRange()
      rg.selectNodeContents(el)
      return rg.getBoundingClientRect()
    }
    const PHI = (-6 * Math.PI) / 180
    const cosP = Math.cos(PHI)
    const sinP = Math.sin(PHI)
    let vis = items, N = items.length
    let W = 0, H = 0, cx = 0, cy = 0, a = 0, b = 0, sz = 80, t = 0, last = null, running = false
    let box = { x: 0, y: 0, w: 0, h: 0 }
    const measure = () => {
      W = orbit.clientWidth
      H = orbit.clientHeight
      vis = items.filter((el) => el.offsetParent !== null)
      N = vis.length
      sz = clamp(W * 0.057, 40, 86)
      orbit.style.setProperty('--sz', `${sz}px`)
      const o = orbit.getBoundingClientRect()
      const r = copy.map(textRect)
      const x0 = Math.min(...r.map((q) => q.left)) - o.left
      const x1 = Math.max(...r.map((q) => q.right)) - o.left
      const y0 = Math.min(...r.map((q) => q.top)) - o.top
      const y1 = Math.max(...r.map((q) => q.bottom)) - o.top
      box = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: (x1 - x0) / 2, h: (y1 - y0) / 2 }
      cx = box.x
      cy = box.y
      // Smallest ellipse with the copy's aspect that encloses the padded copy box, capped to the stage
      const hw = box.w + sz * 0.5 + 16
      const hh = box.h + sz * 0.4 + 12
      a = Math.min(hw * Math.SQRT2, W / 2 - sz * 0.5 - 8)
      b = hw < a * 0.97 ? hh / Math.sqrt(1 - (hw / a) ** 2) : hh * 1.9
      b = Math.min(b, Math.min(cy, H - cy) - sz * 0.5 - 6)
    }
    const draw = () => {
      const turn = reduce ? 0.5 : (t / 1000) * ((2 * Math.PI) / 110) + 0.5
      vis.forEach((el, i) => {
        const th = turn + (i * 2 * Math.PI) / N
        const x0 = a * Math.cos(th)
        const y0 = b * Math.sin(th)
        const x = x0 * cosP - y0 * sinP
        const y = x0 * sinP + y0 * cosP
        const d = (Math.sin(th) + 1) / 2
        const k = reduce ? 1 : easeOut(clamp((t - 200 - i * 70) / 1200))
        const s = (0.5 + 0.5 * d) * (0.3 + 0.7 * k)
        const px = x * k
        const py = y * k
        const rad = (s * sz) / 2
        const edge = Math.max(Math.abs(px) - box.w, Math.abs(py) - box.h)
        const clear = clamp((edge + rad) / (2 * rad + 1))
        el.style.transform = `translate3d(${cx + px - sz / 2}px, ${cy + py - sz / 2}px, 0) scale(${s})`
        el.style.opacity = k * (0.55 + 0.45 * d) * (0.18 + 0.82 * clear)
        el.style.zIndex = clear < 1 || d < 0.5 ? Math.round(d * 40) : 60 + Math.round(d * 40)
      })
    }
    const frame = (now) => {
      if (!running) return
      if (last !== null) t += Math.min(now - last, 64)
      last = now
      draw()
      requestAnimationFrame(frame)
    }
    measure()
    draw()
    if (!reduce) {
      watch(orbit, (on) => {
        running = on
        last = null
        if (on) requestAnimationFrame(frame)
      }, 0.01)
    }
    const ro = new ResizeObserver(() => { measure(); draw() })
    ro.observe(orbit)
    copy.forEach((el) => ro.observe(el))
  }

  /* B. Problem: scattered files consolidate into an organised Tools Hub window */
  const chaos = $('#chaos')
  if (chaos) {
    const chips = $$('.fchip', chaos)
    const slots = $$('.slot', chaos)
    const win = $('.hubwin', chaos)
    const seg = $('#chaosSeg')
    let state = 'chaos'
    let manual = false
    chips.forEach((c) => c.style.setProperty('--d', c.dataset.slot ?? 0))
    const layout = () => {
      const W = chaos.clientWidth
      const H = chaos.clientHeight
      const winLeft = (W - win.offsetWidth) / 2
      chips.forEach((c) => {
        const ghost = c.classList.contains('ghost')
        const w = ghost ? (W < 560 ? 176 : 224) : (W < 560 ? 180 : 236)
        c._s = { x: +c.dataset.x * (W - w), y: +c.dataset.y * (H - 40), r: +c.dataset.r, w }
        const slot = slots[c.dataset.slot]
        c._t = slot ? { x: winLeft + slot.offsetLeft, y: win.offsetTop + slot.offsetTop, w: slot.offsetWidth } : null
      })
    }
    const section = chaos.closest('section')
    const lines = $$('.frictions .fx > span', section)
    const apply = () => {
      chaos.dataset.state = state
      section.dataset.chaos = state
      lines.forEach((l) => l.setAttribute('aria-hidden', String(l.classList.contains('hub') !== (state === 'tidy'))))
      chips.forEach((c) => {
        const tidy = state === 'tidy'
        const p = tidy && c._t ? c._t : c._s
        const rot = tidy && c._t ? 0 : c._s.r
        c.style.width = `${p.w}px`
        c.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${rot}deg)${tidy && !c._t ? ' scale(0.92)' : ''}`
        c.style.opacity = tidy && !c._t ? 0 : 1
      })
      setSeg(seg, state === 'tidy' ? 1 : 0)
    }
    const refit = () => {
      chaos.classList.add('nt')
      layout()
      apply()
      requestAnimationFrame(() => requestAnimationFrame(() => chaos.classList.remove('nt')))
    }
    refit()
    new ResizeObserver(refit).observe(chaos)
    $$('button', seg).forEach((btn) => btn.addEventListener('click', () => {
      manual = true
      state = btn.dataset.chaos
      apply()
    }))
    let played = false
    watch(chaos, (on) => {
      if (!on || played || manual) return
      played = true
      setTimeout(() => { if (!manual) { state = 'tidy'; apply() } }, 900)
    }, 0.55)
  }

  /* C. Workflow: Create, Install, Share, Sync */
  const wf = $('#wf')
  if (wf) {
    const seg = $('#wfSeg')
    const panes = $$('.pane', wf)
    const scenes = $$('.scene', wf)
    const tabs = $$('button', seg)
    let cur = 0
    let auto = true
    let inView = false
    let timer = null
    const go = (n) => {
      cur = (n + panes.length) % panes.length
      wf.dataset.active = cur
      panes.forEach((p, i) => p.classList.toggle('on', i === cur))
      scenes.forEach((s, i) => s.classList.toggle('on', i === cur))
      setSeg(seg, cur)
    }
    const arm = () => {
      clearInterval(timer)
      if (auto && inView && !reduce) timer = setInterval(() => go(cur + 1), 6500)
    }
    tabs.forEach((t, i) => t.addEventListener('click', () => { auto = false; arm(); go(i) }))
    seg.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      auto = false; arm()
      go(cur + (e.key === 'ArrowRight' ? 1 : -1))
      tabs[cur].focus()
    })
    let x0 = null
    wf.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX }, { passive: true })
    wf.addEventListener('touchend', (e) => {
      if (x0 === null) return
      const dx = e.changedTouches[0].clientX - x0
      if (Math.abs(dx) > 40) { auto = false; arm(); go(cur + (dx < 0 ? 1 : -1)) }
      x0 = null
    })
    go(0)
    watch(wf, (on) => { inView = on; arm() }, 0.35)
  }

  /* D. Intelligent installation: five phases, auto-playing until the visitor takes over */
  const ins = $('#ins')
  if (ins) {
    const steps = $$('#tl li')
    const desc = $('#tlDesc')
    const osSeg = $('#osSeg')
    const texts = steps.map((li) => $('small', li).textContent)
    let phase = 0
    let manual = false
    let timer = null
    const setPhase = (n) => {
      phase = n
      for (let i = 1; i <= 5; i++) ins.classList.toggle(`p${i}`, n >= i)
      steps.forEach((li, i) => {
        li.classList.toggle('done', i + 1 < n)
        li.classList.toggle('cur', i + 1 === n)
      })
      desc.textContent = n ? `${n}. ${texts[n - 1]}` : ''
    }
    const setOs = (os) => {
      $$('.ipath code', ins).forEach((c) => { c.textContent = c.dataset[os] })
      setSeg(osSeg, os === 'mac' ? 1 : 0)
    }
    $$('button', osSeg).forEach((b) => b.addEventListener('click', () => setOs(b.dataset.os)))
    setOs(/Mac/i.test(navigator.userAgent) && !/iPhone|iPad/i.test(navigator.userAgent) ? 'mac' : 'win')
    const next = () => {
      if (manual) return
      const hold = phase === 5 ? 5200 : phase === 0 ? 900 : 2100
      timer = setTimeout(() => { setPhase(phase === 5 ? 0 : phase + 1); next() }, hold)
    }
    steps.forEach((li, i) => $('button', li).addEventListener('click', () => {
      manual = true
      clearTimeout(timer)
      setPhase(i + 1)
    }))
    if (reduce) setPhase(5)
    else watch(ins, (on) => {
      clearTimeout(timer)
      if (on && !manual) { if (phase === 5) setPhase(0); next() }
    }, 0.45)
  }

  /* E. Sync: edit, publish, update. Nothing installs until the visitor clicks Update. */
  const sy = $('#sy')
  if (sy) {
    const act = $('#syAct')
    const wsV = $('#syWsV')
    const wsB = $('#syWsB')
    const shV = $('#syShV')
    const hint = $('#syHint')
    const devs = $$('[data-dev]', sy)
    const copy = {
      0: 'Edit a tool, publish it, then update a computer. Nothing installs until you choose.',
      1: 'You changed the tool. Publish it to the shared folder.',
      2: 'Other computers now see an update. Click Update on one.',
      3: 'Everything is on 1.1.0. One library, one source of truth.'
    }
    let s = 0
    let timers = []
    const clear = () => { timers.forEach(clearTimeout); timers = [] }
    const render = () => {
      sy.dataset.s = s
      const published = s === 2
      wsV.textContent = published ? '1.1.0' : '1.0.0'
      shV.textContent = published ? '1.1.0' : '1.0.0'
      wsB.textContent = s === 1 ? 'Edited' : 'Published'
      wsB.className = `badge ${s === 1 ? 'draft' : 'ok'}`
      act.textContent = s === 0 ? 'Edit the tool' : s === 1 ? 'Publish' : 'Published'
      act.disabled = published
      act.classList.toggle('dark', s === 1)
      act.classList.toggle('pulse', s < 2)
      act.style.opacity = published ? 0 : 1
      act.setAttribute('aria-hidden', String(published))
      const pending = devs.filter((d) => !d.classList.contains('done'))
      $$('[data-up]', sy).forEach((u) => u.classList.toggle('pulse', published && pending.length > 0))
      hint.textContent = published && pending.length === 0 ? copy[3] : copy[s]
    }
    const advance = () => { if (s < 2) { s += 1; render() } }
    act.addEventListener('click', () => { clear(); advance() })
    devs.forEach((d) => $('[data-up]', d).addEventListener('click', () => {
      d.classList.add('done')
      $('[data-iv]', d).textContent = '1.1.0'
      render()
    }))
    const play = () => {
      clear()
      timers.push(setTimeout(advance, 1300), setTimeout(advance, 2900))
    }
    $('#syReset').addEventListener('click', () => {
      clear()
      s = 0
      devs.forEach((d) => { d.classList.remove('done'); $('[data-iv]', d).textContent = '1.0.0' })
      render()
      if (!reduce) play()
    })
    render()
    let started = false
    watch(sy, (on) => {
      if (on && !started) { started = true; if (reduce) { s = 2; render() } else play() }
    }, 0.55)
  }

  /* Downloads: OS detection and latest release assets */
  const ua = navigator.userAgent
  const os = /Windows/i.test(ua) ? 'win' : /Mac/i.test(ua) && !/iPhone|iPad/i.test(ua) ? 'mac' : 'other'
  const heroCta = $('#heroCta')
  const heroMeta = $('#heroMeta')
  const dlMeta = $('#dlMeta')
  const label = { win: 'Windows', mac: 'macOS' }

  if (label[os]) {
    heroCta.textContent = `Download for ${label[os]}`
    heroMeta.textContent = os === 'mac' ? 'Free. Apple Silicon and Intel builds.' : 'Free. Windows 10 and later.'
  }

  const pick = (assets, key) => {
    const re = key === 'win' ? /win.*\.exe$/i : key === 'mac-arm64' ? /mac-arm64.*\.dmg$/i : /mac-x64.*\.dmg$/i
    return assets.find((a) => re.test(a.name))
  }

  const apply = async (release) => {
    const assets = release.assets || []
    $$('[data-asset]').forEach((a) => {
      const hit = pick(assets, a.dataset.asset)
      if (hit) a.href = hit.browser_download_url
    })
    const v = (release.tag_name || '').replace(/^v/, '')
    if (v) {
      const date = release.published_at ? new Date(release.published_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : ''
      dlMeta.innerHTML = `Version ${v}${date ? ` &middot; ${date}` : ''} &middot; <a class="link" href="${release.html_url || FALLBACK}" style="color:#8ab4ff">Release notes and all downloads</a>`
      heroMeta.textContent = `Version ${v}. Free for macOS and Windows.`
    }
    if (os === 'win') {
      const w = pick(assets, 'win'); if (w) heroCta.href = w.browser_download_url
    } else if (os === 'mac') {
      let arch = ''
      try { arch = (await navigator.userAgentData?.getHighEntropyValues(['architecture']))?.architecture || '' } catch {}
      const m = arch === 'arm' ? pick(assets, 'mac-arm64') : arch === 'x86' ? pick(assets, 'mac-x64') : null
      if (m) heroCta.href = m.browser_download_url
    }
  }

  const cached = (() => { try { return JSON.parse(sessionStorage.getItem('th-release')) } catch { return null } })()
  if (cached) apply(cached)
  else {
    fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((rel) => { try { sessionStorage.setItem('th-release', JSON.stringify(rel)) } catch {} return apply(rel) })
      .catch(() => { /* keep the /releases/latest fallback links */ })
  }
})()
