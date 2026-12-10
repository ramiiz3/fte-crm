(() => {
  const message = document.getElementById('checkin-message');
  const params = new URLSearchParams(location.search);
  const badge = params.get('badge') || '';
  const brand = params.get('brand') || '';
  const edition = params.get('edition') || '';
  if (!/^[0-9a-f-]{36}$/i.test(badge)) {
    message.textContent = 'This QR code is incomplete or invalid. Please ask the event registration desk for assistance.';
    document.querySelector('.checkin-spinner')?.remove();
    return;
  }
  const next = new URL('/', location.origin);
  next.searchParams.set('badge', badge);
  if (brand) next.searchParams.set('brand', brand);
  if (edition) next.searchParams.set('edition', edition);
  message.textContent = 'Opening the authorised staff workspace. Sign in if prompted to verify this attendee.';
  location.replace(next.pathname + next.search);
})();
