# sunbird-plugins

Personal Sunbird plugins.

## Nix / nixcord

Add the flake input:

```nix
inputs.sunbird-plugins.url = "github:AniviaFlome/sunbird-plugins";
```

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
