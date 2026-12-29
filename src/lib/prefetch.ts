// Warm the big lazy route chunks before the user actually navigates, so opening a
// title (and hitting Play) feels instant instead of waiting on a chunk download.
// Calling import() again is free after the first time — the bundler dedupes it.
export const warmTitle = () => import("../pages/Title");
export const warmWatch = () => import("../pages/Watch");
export const warmCollection = () => import("../pages/Collection");
