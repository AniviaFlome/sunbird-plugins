{
  description = "Sunbird plugins";

  outputs = _: {
    plugins = {
      quickfind = ./dist/quickfind.js;
    };
  };
}
