declare module "lucide-react" {
  import type { ComponentType, SVGProps } from "react";

  export type IconProps = SVGProps<SVGSVGElement> & {
    size?: number | string;
  };

  export const FileJson: ComponentType<IconProps>;
  export const Loader2: ComponentType<IconProps>;
  export const Pause: ComponentType<IconProps>;
  export const Play: ComponentType<IconProps>;
  export const RotateCcw: ComponentType<IconProps>;
  export const Send: ComponentType<IconProps>;
  export const SkipForward: ComponentType<IconProps>;
}
