const fs = require("fs");
const path = require("path");
const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");
const walkSync = require("klaw-sync");
const mime = require("mime-types");

const {
  logFatal
} = require("../utils/log");

const stringify = require("../utils/stringify");

const { BUCKET, BUCKET_REGION } = require("../constants");

module.exports = (theme, releaseDir, assetsDir, apiClient, bundled, cb) => {
  fetchReleaseCredentials(theme, apiClient, (credentials) => {
    const files = filesToUpload(releaseDir, assetsDir, bundled);
    uploadRelease(credentials, files, cb);
  });
}

const fetchReleaseCredentials = (theme, apiClient, cb) => {
  apiClient.fetchReleaseCredentials(theme, (ok, response) => {
    if (!ok) {
      logFatal(`error fetching release credentials: ${stringify(response)}`);
    }
    cb(response);
  });
}

const filesToUpload = (releaseDir, assetsDir, bundled) => {
  const assets = walkSync(path.join(releaseDir, assetsDir), { nodir: true }).map(({ path: p }) => {
    return path.relative(process.cwd(), p);
  });
  if (bundled) {
    return [
      path.join(releaseDir, "bundle.tar.gz")
    ].concat(assets);
  }
  return assets;
}

const s3Client = ({ access_key_id, secret_access_key, session_token }) => {
  return new S3Client({
    credentials: {
      accessKeyId: access_key_id,
      secretAccessKey: secret_access_key,
      sessionToken: session_token,
    },
    region: BUCKET_REGION
  });
}

const toUnixPath = p => p.replace(/[\\/]+/g, '/').replace(/^([a-zA-Z]+:|\.\/)/, '');

const uploadFile = async (s3, baseParams, filePath) => {
  const params = {
    ...baseParams,
    Key: toUnixPath(filePath),
    Body: fs.readFileSync(filePath),
    ContentType: mime.lookup(filePath) || null
  };

  await s3.send(new PutObjectCommand(params));
  return params.Key;
}

const uploadRelease = (credentials, files, cb) => {
  const s3 = s3Client(credentials);

  const baseParams = {
    Bucket: BUCKET,
    ACL: "public-read"
  };

  Promise.all(files.map(filePath => uploadFile(s3, baseParams, filePath))).then(
    cb,
    err => logFatal(`error uploading file: ${stringify(err)}`)
  );
}
