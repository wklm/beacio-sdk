/**
 * The beacio default accent: white text on it measures 4.94:1, WCAG AA
 * for normal-size text. A zero-DOM leaf shared by the install banner (sheet and
 * bar default) and the error presenter's retry button, so the surfaces
 * cannot drift and a presentError-only consumer never pulls in the banner code.
 */
export const DEFAULT_ACCENT = '#006edb';
