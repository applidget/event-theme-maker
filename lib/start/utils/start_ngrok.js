const ngrok = require("@ngrok/ngrok");
const { logFatal } = require("../../utils/log");

module.exports = ({ port, ngrokToken }, callback) => {
  ngrok.forward({ addr: port, authtoken: ngrokToken })
    .then(listener => {
      callback(listener.url())
    })
    .catch(err => {
      logFatal(`something went wrong 😢: ${err}\n💡 make sure this process is not already running and that the port ${port} is free`);
    });
}
