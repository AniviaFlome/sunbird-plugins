# sunbird-plugins

Personal Sunbird plugins.

## Nix / nixcord

Add the flake input:

```nix
inputs.sunbird-plugins.url = "github:AniviaFlome/sunbird-plugins";
```

```nix
programs.nixcord = {
  discord.phoenix.sunbird.userPlugins.quickfind =
    inputs.sunbird-plugins.plugins.quickfind;

  config.plugins.sunbird.quickfind = {
    enable = true;
    # Optional settings, e.g.:
    # friendsOnly = true;
    # kindOrder = "servers-first";
  };
};
```

## Plugins

- quickfind — Improved Discord Search.
