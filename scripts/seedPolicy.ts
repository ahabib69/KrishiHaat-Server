const isLoopbackMongoUri = (uri: string) => {
  try {
    const hostname = new URL(uri).hostname.toLowerCase().replace(/^\[|\]$/g, '');

    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
};

export const getDevelopmentSeedPassword = (
  nodeEnv: string,
  mongodbUri: string,
  allowRemoteDemoSeed: string | undefined,
  configuredPassword: string | undefined,
  developmentPassword: string,
) => {
  if (nodeEnv === 'production') {
    throw new Error('The development seed is disabled in production.');
  }

  if (!isLoopbackMongoUri(mongodbUri) && allowRemoteDemoSeed !== 'true') {
    throw new Error('The development seed refuses a non-local database without explicit non-production opt-in.');
  }

  return configuredPassword || developmentPassword;
};
