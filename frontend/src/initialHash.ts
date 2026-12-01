/** The URL fragment the app was opened with, read before anything else runs (the sign-in client may
 * clear URL fragments while it starts). Old links like /me/practice#team still open the right
 * Settings section (ux-agent). */
export const initialHash = typeof window === 'undefined' ? '' : window.location.hash
