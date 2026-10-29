export interface JellyfinUserData {
  Played?: boolean;
  PlaybackPositionTicks?: number;
  LastPlayedDate?: string;
  IsFavorite?: boolean;
  [key: string]: unknown;
}

export interface JellyfinItem {
  Id?: string;
  Name?: string;
  Type?: string;
  ProductionYear?: number;
  RunTimeTicks?: number;
  SeriesId?: string;
  SeriesName?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  UserData?: JellyfinUserData;
  [key: string]: unknown;
}

export interface JellyfinChapter {
  StartPositionTicks?: number;
  Name?: string;
  [key: string]: unknown;
}

export interface JellyfinPlayState {
  PositionTicks?: number;
  IsPaused?: boolean;
  CanSeek?: boolean;
  [key: string]: unknown;
}

export interface JellyfinNowPlayingItem {
  Id?: string;
  Name?: string;
  Type?: string;
  RunTimeTicks?: number;
  Chapters?: JellyfinChapter[];
  [key: string]: unknown;
}

export interface JellyfinSession {
  Id?: string;
  Client?: string;
  SupportsRemoteControl?: boolean;
  LastActivityDate?: string;
  LastPlaybackCheckIn?: string;
  NowPlayingItem?: JellyfinNowPlayingItem;
  PlayState?: JellyfinPlayState;
  [key: string]: unknown;
}
