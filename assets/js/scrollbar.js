(() => {
  const root = document.documentElement;
  let bar = document.querySelector('.page-scrollbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'page-scrollbar';
    bar.innerHTML = '<div class="page-scrollbar__thumb" role="scrollbar" aria-label="Desplazamiento de página" aria-orientation="vertical" tabindex="0"></div>';
    document.body.append(bar);
  }
  const thumb = bar.querySelector('.page-scrollbar__thumb');
  const revealTarget = document.querySelector('#historia .title');

  if (revealTarget && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      bar.classList.add('is-visible');
      observer.disconnect();
    }, { threshold: 0.2, rootMargin: '0px 0px -18% 0px' });
    observer.observe(revealTarget);
  } else {
    bar.classList.add('is-visible');
  }

  let maxScroll = 0;
  let dragging = false;
  let dragY = 0;
  let dragScroll = 0;

  const update = () => {
    const viewport = window.innerHeight;
    maxScroll = Math.max(0, root.scrollHeight - viewport);
    const height = maxScroll ? Math.min(viewport, Math.max(30, viewport * viewport / root.scrollHeight)) : Math.min(120, viewport);
    const top = maxScroll ? window.scrollY / maxScroll * (viewport - height) : 0;
    thumb.style.height = `${height}px`;
    thumb.style.transform = `translateY(${top}px)`;
    thumb.setAttribute('aria-valuemin', '0');
    thumb.setAttribute('aria-valuemax', String(maxScroll));
    thumb.setAttribute('aria-valuenow', String(Math.round(window.scrollY)));
    bar.hidden = false;
  };

  const scheduleUpdate = () => requestAnimationFrame(update);
  addEventListener('scroll', scheduleUpdate, { passive: true });
  addEventListener('resize', scheduleUpdate, { passive: true });
  addEventListener('load', scheduleUpdate, { once: true });
  new ResizeObserver(scheduleUpdate).observe(document.body);

  thumb.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !maxScroll) return;
    dragging = true;
    dragY = e.clientY;
    dragScroll = window.scrollY;
    thumb.setPointerCapture(e.pointerId);
    thumb.classList.add('is-dragging');
    e.preventDefault();
  });

  thumb.addEventListener('pointermove', e => {
    if (!dragging) return;
    const range = window.innerHeight - thumb.offsetHeight;
    const scrollRange = root.scrollHeight - window.innerHeight;
    if (range > 0) window.scrollTo(0, dragScroll + (e.clientY - dragY) * scrollRange / range);
  });

  const stopDragging = () => {
    dragging = false;
    thumb.classList.remove('is-dragging');
  };
  thumb.addEventListener('pointerup', stopDragging);
  thumb.addEventListener('pointercancel', stopDragging);
  thumb.addEventListener('keydown', e => {
    const step = e.shiftKey ? window.innerHeight : 48;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') window.scrollBy(0, step);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') window.scrollBy(0, -step);
    else if (e.key === 'PageDown') window.scrollBy(0, window.innerHeight);
    else if (e.key === 'PageUp') window.scrollBy(0, -window.innerHeight);
    else if (e.key === 'Home') window.scrollTo(0, 0);
    else if (e.key === 'End') window.scrollTo(0, maxScroll);
    else return;
    e.preventDefault();
  });

  update();
})();
