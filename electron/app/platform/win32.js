module.exports = {
  // The frontend and the file names in its address use "/".
  toFrontendPath: file => file.replace(/\\/g, '/')
};
