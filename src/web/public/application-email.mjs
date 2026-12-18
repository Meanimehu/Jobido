// A change invalidates the last reviewed message. Opening Gmail is always the
// person's link click; loading this module never opens a window or sends mail.
const form = document.getElementById('application-email-form');
const reviewed = document.getElementById('email-reviewed');
const stale = document.getElementById('email-stale');
if (form && reviewed && stale) {
  const invalidate = () => {
    reviewed.hidden = true;
    stale.hidden = false;
    document.getElementById('email-gmail-link')?.removeAttribute('href');
  };
  form.addEventListener('input', invalidate);
  form.addEventListener('change', invalidate);
}
