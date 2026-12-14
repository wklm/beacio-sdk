// Reserved test hosts only. No CLI flag or project setting can turn on a release.
export const PREVIEW_RELEASE = Object.freeze({
  enabled: false,
  apiOrigin: 'https://control.example',
  appsDomain: 'apps.example',
});

// Keep help independent of every app and its lifetime. Never append project data.
export const PREVIEW_ABUSE_URL = PREVIEW_RELEASE.apiOrigin + '/abuse';
