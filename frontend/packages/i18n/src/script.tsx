// Inline <head> script: sets <html lang dir> from the saved choice before the first paint, so Arabic never flashes
// left-to-right. Render it in the root layout's <head>, and give <html> `suppressHydrationWarning` (the script changes
// lang/dir before React hydrates). Server-safe: no hooks, no 'use client'.

const SOURCE =
  "(function(){try{var m=document.cookie.match(/(?:^|; )liwa_locale=(en|ar)/),l=m?m[1]:null;" +
  "if(!l){try{var s=localStorage.getItem('liwa.locale');if(s==='en'||s==='ar')l=s}catch(e){}}" +
  "l=l||'en';var d=document.documentElement;d.lang=l;d.dir=l==='ar'?'rtl':'ltr'}catch(e){}})()";

/** `<head><LocaleScript /></head>` in each app's root layout. */
export function LocaleScript({ nonce }: { nonce?: string }) {
  return <script id="liwa-locale" nonce={nonce} dangerouslySetInnerHTML={{ __html: SOURCE }} />;
}

/** The script body, for apps that inject it themselves (e.g. a CSP hash). */
export const LOCALE_SCRIPT_SOURCE = SOURCE;
