/* Marquee brand — the approved premium mark (a theater "M" with a golden
   spotlight and marquee bulbs) + a Montserrat SemiBold wordmark. */

export function LogoMark({ size = 32, className = "" }: { size?: number; className?: string }) {
  return (
    <img
      /* the top-bar mark is ~30px: a 128px WebP (3 KB) covers it at 3× density. The 256px PNG
         (77 KB, loaded on every page) is kept for the big marks on the sign-in screens. */
      src={size <= 40 ? "/marquee-mark-128.webp" : "/marquee-mark.png"}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={className}
      style={{ display: "block", borderRadius: Math.round(size * 0.24) }}
    />
  );
}

export function Wordmark({ className = "", spacing = "0.2em" }: { className?: string; spacing?: string }) {
  return (
    <span className={"font-wordmark font-semibold uppercase leading-none " + className} style={{ letterSpacing: spacing }}>
      Marquee
    </span>
  );
}

export function Brand({ mark = 32, text = "text-[16px]", className = "" }: { mark?: number; text?: string; className?: string }) {
  return (
    <div className={"flex select-none items-center gap-2.5 " + className}>
      <LogoMark size={mark} />
      <Wordmark className={text} />
    </div>
  );
}
