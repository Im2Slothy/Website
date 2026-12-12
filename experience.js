(() => {
    const timeline = document.querySelector('.timeline');
    const roles = [...timeline.querySelectorAll('article')];
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame, active;

    function update() {
        frame = null;
        const bounds = timeline.getBoundingClientRect();
        const focus = innerHeight * 0.4;
        const progress = Math.max(0, Math.min(bounds.height, focus - bounds.top));
        const current = roles.find(role => role.getBoundingClientRect().bottom > focus)
            || roles[roles.length - 1];
        if (active !== current) {
            active?.classList.remove('current');
            current.classList.add('current');
            active = current;
        }
        timeline.style.setProperty('--progress', reduced.matches ? '0px' : progress + 'px');
    }

    function schedule() {
        if (!frame) frame = requestAnimationFrame(update);
    }

    addEventListener('scroll', schedule, {passive:true});
    addEventListener('resize', schedule);
    reduced.addEventListener('change', schedule);
    new ResizeObserver(schedule).observe(document.querySelector('main'));
    update();
})();
