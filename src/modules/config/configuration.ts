export default () => ({
  port: parseInt(process.env.PORT ?? '8080', 10),
  jwt: {
    secret: process.env.REGISTRY_JWT_SECRET,
  },
  kms: {
    projectId: process.env.KMS_PROJECT_ID,
    location: process.env.KMS_LOCATION ?? 'global',
    keyRing: process.env.KMS_KEY_RING,
    keyName: process.env.KMS_KEY_NAME,
  },
  identityDocs: {
    bucketName: process.env.IDENTITY_DOCS_BUCKET,
  },
});
