/**
 * Copies all active stylesheets (<style> and <link rel="stylesheet">),
 * root <html> classes, data-theme attribute, and inline CSS variables
 * from the main document into a Document Picture-in-Picture document.
 */
export function copyStylesToPiPDocument(sourceDoc: Document, targetDoc: Document): number {
  let copied = 0;

  // Copy html className (includes next/font CSS variable classes) & data-theme
  targetDoc.documentElement.className = sourceDoc.documentElement.className;
  const theme = sourceDoc.documentElement.getAttribute('data-theme');
  if (theme) {
    targetDoc.documentElement.setAttribute('data-theme', theme);
  }
  if (sourceDoc.documentElement.style.cssText) {
    targetDoc.documentElement.style.cssText = sourceDoc.documentElement.style.cssText;
  }

  // Copy <link rel="stylesheet"> and <style> elements from head
  const styleNodes = Array.from(
    sourceDoc.head.querySelectorAll('link[rel="stylesheet"], style')
  );
  for (const node of styleNodes) {
    const clone = targetDoc.importNode(node, true);
    targetDoc.head.appendChild(clone);
    copied++;
  }

  // Also ensure any CSSOM-only stylesheets (e.g. dev HMR) are copied
  if (copied === 0 && sourceDoc.styleSheets) {
    Array.from(sourceDoc.styleSheets).forEach((sheet) => {
      try {
        if (sheet.cssRules) {
          const style = targetDoc.createElement('style');
          style.textContent = Array.from(sheet.cssRules)
            .map((r) => r.cssText)
            .join('');
          targetDoc.head.appendChild(style);
          copied++;
        }
      } catch {
        if (sheet.href) {
          const link = targetDoc.createElement('link');
          link.rel = 'stylesheet';
          link.href = sheet.href;
          targetDoc.head.appendChild(link);
          copied++;
        }
      }
    });
  }

  return copied;
}

/**
 * Awaits document.fonts.ready in the PiP window with a short timeout fallback
 * so text renders cleanly without ever remaining invisible.
 */
export async function waitForPiPFonts(targetDoc: Document, timeoutMs = 300): Promise<void> {
  const fontsReady = (targetDoc as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts?.ready;
  if (!fontsReady) return;
  await Promise.race([
    fontsReady.catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}
