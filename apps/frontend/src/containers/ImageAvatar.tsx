import { clsx } from "clsx";

export function ImageAvatar(props: {
  ref?: React.Ref<HTMLImageElement>;
  className?: string;
  src: string;
  alt?: string;
  onError?: () => void;
}) {
  const { ref, ...rest } = props;
  return (
    <img
      ref={ref}
      {...rest}
      className={clsx(rest.className, "shrink-0 rounded-full")}
    />
  );
}
