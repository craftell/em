export type RemoteMocks = {
  read: (url: string) => Buffer | string;
  retain: (urls: ReadonlySet<string>) => void;
  close: () => void;
};

export function createRemoteMocks(): RemoteMocks;
