const track = document.querySelector('#backgroundMusic');
const toggle = document.querySelector('#musicToggle');
const volume = document.querySelector('#volumeSlider');

let previous;
try {
    previous = JSON.parse(sessionStorage.getItem('dkPlayback'));
} catch { /* Playback still works without browser storage. */ }

if (previous) {
    volume.value = previous.volume;
    track.currentTime = previous.time;
}
track.volume = Number(volume.value);
volume.oninput = () => { track.volume = Number(volume.value); };
function updatePlayer(playing) {
    toggle.classList.toggle('playing', playing);
    toggle.title = (playing ? 'Pause' : 'Play') + ' Donkey Kong music';
    toggle.setAttribute('aria-label', toggle.title);
}
track.onplaying = () => updatePlayer(true);
track.onpause = () => updatePlayer(false);

let requested = previous?.playing ?? false;
function playMusic() {
    requested = true;
    track.play().catch(() => {
        if (!requested) return;
        updatePlayer(false);
        document.addEventListener('click', startOnInteraction);
    });
}

function startOnInteraction(event) {
    if (event.target.closest('#musicToggle')) return;
    document.removeEventListener('click', startOnInteraction);
    playMusic();
}

toggle.onclick = event => {
    event.stopPropagation();
    toggle.focus({ preventScroll: true });
    document.removeEventListener('click', startOnInteraction);
    if (track.paused) playMusic();
    else {
        requested = false;
        track.pause();
    }
};

window.addEventListener('pagehide', () => {
    try {
        sessionStorage.setItem('dkPlayback', JSON.stringify({
            playing: requested, time: track.currentTime, volume: volume.value
        }));
    } catch { /* Storage may be disabled. */ }
});

if (requested) playMusic();
else if (!previous) document.addEventListener('click', startOnInteraction);
