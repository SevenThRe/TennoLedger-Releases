export interface ReleaseManifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: {
    'windows-x86_64': {
      url: string;
      signature: string;
    };
  };
}

export function manifest(
  version: string,
  url: string,
  signature: string,
  notes?: string,
): ReleaseManifest;
