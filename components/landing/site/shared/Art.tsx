import Image from "next/image";
import type { CSSProperties } from "react";
import type { Asset } from "../assets";
import s from "./shared.module.css";

/**
 * One illustration layer cut from an approved mockup. On desktop it sits at its mockup rectangle, measured from the
 * section frame's top-left (`originX`/`originY`: the mockup point the frame's top-left corresponds to), so the
 * composition matches the mockup. Below 1180px the section's own className decides size and position.
 * `alt=""` for decoration; describe the scene when it carries meaning.
 */
export function Art({
  asset,
  alt,
  className,
  style,
  originX = 0,
  originY = 0,
  preload = false,
  sizes,
  ...rest
}: {
  asset: Asset;
  alt: string;
  className?: string;
  style?: CSSProperties;
  originX?: number;
  originY?: number;
  preload?: boolean;
  sizes?: string;
  "data-reveal"?: string;
  "data-intro"?: string;
  "data-loop"?: string;
}) {
  const vars = {
    "--ax": asset.x - originX,
    "--ay": asset.y - originY,
    "--aw": asset.w,
    "--ah": asset.h,
    ...style,
  } as CSSProperties;
  const desktopVw = ((asset.w / 1672) * 100).toFixed(2);
  return (
    <Image
      src={asset.src}
      width={asset.w}
      height={asset.h}
      alt={alt}
      className={`${s.art} ${className ?? ""}`}
      style={vars}
      sizes={sizes ?? `(min-width: 1180px) min(${asset.w}px, ${desktopVw}vw), 80vw`}
      preload={preload}
      {...(preload ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
      draggable={false}
      {...rest}
    />
  );
}
