// Applies the saved theme before the first paint (ADR 0036 F1). Reads only
// reader:v1:theme and writes nothing; the app does the rest.
try {
  const t = window.localStorage.getItem('reader:v1:theme');
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
} catch {
  // Storage blocked: the system theme applies.
}
