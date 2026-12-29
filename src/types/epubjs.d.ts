// epub.js ships no first-class TS types for our usage; treat it structurally.
declare module "epubjs" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ePub: any;
  export default ePub;
}
