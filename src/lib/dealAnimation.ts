// Center-outward card dealing animation. Cards are spawned on document.body with
// position: fixed, so no scrolling container can clip them on mobile.
export function spawnDealAnimation(seatCount: number, intervalMs = 65): () => void {
  const seats = Math.max(1, seatCount);
  const bursts = Math.max(12, seats * 3);
  let count = 0;
  const iv = window.setInterval(() => {
    if (count >= bursts) {
      clearInterval(iv);
      return;
    }
    const el = document.createElement('div');
    el.className = 'deal-flying-card';
    const seat = count % seats;
    // Aim each burst at where that seat sits around the table, starting at the top.
    const angle = (seat / seats) * Math.PI * 2 - Math.PI / 2;
    const tx = Math.cos(angle) * (window.innerWidth / 2 + 60);
    const ty = Math.sin(angle) * (window.innerHeight / 2 + 60);
    el.style.setProperty('--tx', `${tx}px`);
    el.style.setProperty('--ty', `${ty}px`);
    el.style.setProperty('--rot', `${(Math.random() - 0.5) * 36}deg`);
    document.body.appendChild(el);
    window.setTimeout(() => el.remove(), 480);
    count++;
  }, intervalMs);
  return () => clearInterval(iv);
}
