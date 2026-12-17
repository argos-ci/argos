export function Sidebar(props: {
  children: React.ReactNode;
  "aria-label": string;
}) {
  return <aside {...props} className="flex min-h-0 max-w-80 flex-1 flex-col" />;
}
