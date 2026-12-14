// CSS Modules inside the package are compiled by each Next app (transpilePackages); this lets `tsc --noEmit` pass here.
declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}
