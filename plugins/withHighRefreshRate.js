const { withMainActivity } = require('expo/config-plugins');

/**
 * Expo config plugin to request the device's highest supported display refresh rate
 * (e.g. 90Hz / 120Hz) on Android by setting `preferredDisplayModeId` in MainActivity.
 */
module.exports = function withHighRefreshRate(config) {
  return withMainActivity(config, (mod) => {
    let src = mod.modResults.contents;
    if (src.includes('preferredDisplayModeId')) return mod;

    if (!src.includes('import android.view.Display')) {
      src = src.replace(
        'import android.os.Bundle',
        'import android.os.Bundle\nimport android.view.Display',
      );
    }

    const snippet = `
    // Request highest supported refresh rate (e.g. 120Hz) at native resolution
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val disp: Display? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else @Suppress("DEPRECATION") windowManager.defaultDisplay
      val cur = disp?.mode
      val best = disp?.supportedModes
        ?.filter { cur == null || (it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight) }
        ?.maxByOrNull { it.refreshRate }
      if (best != null) {
        window.attributes = window.attributes.apply { preferredDisplayModeId = best.modeId }
      }
    }`;

    src = src.replace('super.onCreate(null)', `super.onCreate(null)${snippet}`);
    mod.modResults.contents = src;
    return mod;
  });
};
