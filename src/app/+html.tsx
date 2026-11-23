import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

/**
 * The HTML page around the web build. Runs only in Node.js at build time (no window/document here).
 * Adds what the installed web app ("Add to Home Screen") needs: manifest, icon and iPhone settings.
 */
export default function Root({ children }: PropsWithChildren) {
  const { headNodes, bodyNodes, htmlAttributes, bodyAttributes } = useServerDocumentContext();

  return (
    <html lang="sq" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        {/* viewport-fit=cover lets the app draw under the iPhone notch/home bar (safe-area insets add the padding);
            maximum-scale=1 stops iOS from zooming in when a text field is tapped (pinch zoom still works). */}
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
        <title>Mirëmbajtja e Oborrit</title>

        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#F3F5F1" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Sallagrazhda" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />

        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: pageStyle }} />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        <div id="top-edge" aria-hidden="true" />
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}

// Same background as the app so there's no white flash, and no rubber-band bounce of the whole page.
// #top-edge: iOS 26 draws a blur over the top of Home Screen web apps unless a solid fixed element
// touches the top edge; then it uses that element's colour instead. Same colour as the app background.
const pageStyle = `
html, body { background-color: #F3F5F1; }
body { overscroll-behavior: none; }
/* No browser focus ring around text fields, like in the phone app. */
input:focus, textarea:focus { outline: none; }
#top-edge {
  position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647;
  height: calc(env(safe-area-inset-top, 0px) + 6px);
  background-color: #F3F5F1; pointer-events: none;
}
`;
