{
  description = "Sunbird plugins";

  outputs = _: {
    plugins = {
      QuickFind = ./dist/QuickFind.js;
    };
  };
}
