# sunbird-plugins

Personal Sunbird plugins.

## Install

In Sunbird, open **Settings → Sunbird → Plugins**, choose **+ URL**, and enter:

```text
https://raw.githubusercontent.com/AniviaFlome/sunbird-plugins/main/dist/QuickFind.js
```

Or download [`dist/QuickFind.js`](dist/QuickFind.js) and install it with **+ File**.

## Nix / nixcord

Add the flake input:

```nix
inputs.sunbird-plugins.url = "github:AniviaFlome/sunbird-plugins";
```

With tack, use `tack add sunbird-plugins github:AniviaFlome/sunbird-plugins` instead.

The flake exposes the built bundle as `plugins.QuickFind`. Wire it into nixcord:

```nix
programs.nixcord = {
  discord.phoenix.sunbird.userPlugins.QuickFind =
    inputs.sunbird-plugins.plugins.QuickFind;

  config.plugins.sunbird.QuickFind = {
    enable = true;
    # Optional settings, e.g.:
    # friendsOnly = true;
    # kindOrder = "servers-first";
  };
};
```

## Plugins

- QuickFind — Improved Discord Search.
