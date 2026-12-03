(() => {
  const REPO = 'eidunno777/tools-hub'
  const FALLBACK = `https://github.com/${REPO}/releases/latest`
  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => [...r.querySelectorAll(s)]
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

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
      { threshold: 0.15, rootMargin: '0px 0px -40px 0px' }
    )
    reveals.forEach((el) => obs.observe(el))
  } else {
    reveals.forEach((el) => el.classList.add('in'))
  }

  /* Workflow: dot menu. Click a dot, press arrow keys, or swipe the window. */
  const stage = $('#stage')
  const panes = $$('.pane')
  const scenes = $$('.scene')
  const dots = $$('#dots button')
  let current = 1
  const go = (n) => {
    current = Math.max(1, Math.min(panes.length, n))
    stage.dataset.active = current
    panes.forEach((p) => p.classList.toggle('on', p.dataset.step === String(current)))
    dots.forEach((d) => d.classList.toggle('on', d.dataset.go === String(current)))
    scenes.forEach((s) => s.classList.toggle('on', s.dataset.scene === String(current)))
  }
  dots.forEach((d) => d.addEventListener('click', () => go(Number(d.dataset.go))))
  $('#dots').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    go(current + (e.key === 'ArrowRight' ? 1 : -1))
    dots[current - 1].focus()
  })
  let x0 = null
  const swipe = $('.stepper')
  swipe.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX }, { passive: true })
  swipe.addEventListener('touchend', (e) => {
    if (x0 === null) return
    const dx = e.changedTouches[0].clientX - x0
    if (Math.abs(dx) > 40) go(current + (dx < 0 ? 1 : -1))
    x0 = null
  })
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
