export interface RolePermissions {
  admin?: boolean;
  manageLibraries?: boolean;
  manageUsers?: boolean;
  manageLiveTv?: boolean;
  manageSettings?: boolean;
  editMetadata?: boolean;
  playback?: boolean;
  readOnly?: boolean;
}

export interface ZyUser {
  id: number;
  username: string;
  displayName: string;
  roleId: number;
  roleName: string;
  permissions: RolePermissions;
  avatar: string;
  isBlocked: boolean;
  allowedLibraryIds: number[];
  preferences: {
    theme?: 'dark' | 'light';
    smartTv?: boolean;
    preferredQuality?: string;
    preferredSubtitleLanguage?: string;
    autoPlayNext?: boolean;
  };
  sessionId?: string;
}

export interface LibrarySourceRecord {
  id: number;
  library_id: number;
  name: string;
  folder_path: string;
  is_active: number;
  is_available: number;
  item_count: number;
  last_scan_at: string | null;
  last_error: string;
  created_at: string;
  updated_at: string;
}

export interface LibraryRecord {
  id: number;
  name: string;
  category: string; // Keep legacy database labels readable; new writes use the shared four-category list.
  folder_path: string;
  auto_scan: number;
  last_scan_at: string | null;
  item_count: number;
  created_at: string;
  is_private?: number;
  show_recent?: number;
  sources?: LibrarySourceRecord[];
}

export interface SubtitleTrack {
  label: string;
  lang: string;
  path: string;
}

export interface PlaybackQueueItem {
  id: number;
  title: string;
  thumbnail_path?: string;
  media_type?: MediaItem['media_type'];
}

export interface MediaItem {
  id: number;
  media_file_id?: number;
  library_id: number;
  library_name?: string;
  library_category?: string;
  file_name: string;
  relative_path: string;
  media_type: 'movie' | 'episode' | 'video' | 'music' | 'photo';
  extension: string;
  mime_type: string;
  size_bytes: number;
  duration_sec: number;
  width: number;
  height: number;
  video_codec: string;
  audio_codec: string;
  bitrate: number;
  container: string;
  thumbnail_path: string;
  metadata_json?: string;
  genres_json?: string;
  music_video_type?: string;
  linked_media_file_id?: number | null;
  subtitles_json: string;
  play_count: number;
  movie_id?: number;
  movie_title?: string;
  movie_overview?: string;
  movie_year?: number | null;
  episode_id?: number;
  episode_title?: string;
  season_number?: number;
  episode_number?: number;
  series_id?: number;
  series_title?: string;
  position_sec?: number;
  is_favorite?: number;
  in_my_list?: number;
  created_at: string;
}

export interface MovieRecord {
  id: number;
  media_file_id: number;
  library_id: number;
  title: string;
  original_title: string;
  overview: string;
  year: number | null;
  duration_sec: number;
  rating: string;
  resolution: string;
  format: string;
  genres_json: string;
  file_name: string;
  size_bytes: number;
  width: number;
  height: number;
  video_codec: string;
  audio_codec: string;
  extension: string;
  thumbnail_path: string;
  subtitles_json: string;
  play_count: number;
  is_favorite?: number;
  in_my_list?: number;
}

export interface SeriesRecord {
  id: number;
  library_id: number;
  title: string;
  overview: string;
  year: number | null;
  genres_json: string;
  season_count: number;
  episode_count: number;
  is_favorite?: number;
  first_media_file_id?: number;
  thumbnail_path?: string;
  poster_path?: string;
}

export interface PlaylistRecord {
  id: number;
  name: string;
  source_type: string;
  source_url: string;
  is_active: number;
  channel_count: number;
  last_updated_at: string;
  last_error: string;
}

export interface TVCategory {
  id: number;
  name: string;
  slug: string;
  sort_order: number;
  is_custom: number;
  channel_count?: number;
}

export interface TVChannel {
  id: number;
  playlist_id: number;
  category_id: number | null;
  category_name?: string;
  playlist_name?: string;
  tvg_id: string;
  tvg_name: string;
  tvg_logo: string;
  group_title: string;
  name: string;
  stream_url: string;
  is_hls: number;
  use_proxy: number;
  is_active: number;
  is_published: number;
  play_count: number;
  is_favorite?: number;
}

export interface DashboardStats {
  server: {
    name: string;
    status: string;
    platform: string;
    arch: string;
    hostname: string;
    nodeVersion: string;
    uptimeSec: number;
    runningPort: number;
    configuredPort: number;
    localUrl: string;
    lanAddresses: Array<{
      interfaceName: string;
      address: string;
      netmask: string;
      mac: string;
      url: string;
    }>;
  };
  database: {
    engine: string;
    status: string;
    path: string;
    sizeBytes: number;
  };
  hardware: {
    cpuModel: string;
    cpuCores: number;
    loadAvg1m: number;
    memoryTotalBytes: number;
    memoryUsedBytes: number;
    memoryFreeBytes: number;
    processRssBytes: number;
  };
  storage: {
    totalBytes: number;
    freeBytes: number;
    usedBytes: number;
    mediaCatalogBytes: number;
    libraries: Array<{
      id: number;
      name: string;
      category: string;
      folder_path: string;
      item_count: number;
      size_bytes: number;
    }>;
  };
  counts: {
    libraries: number;
    movies: number;
    series: number;
    episodes: number;
    music: number;
    photos: number;
    videos: number;
    totalMediaBytes: number;
    playlists: number;
    tvChannels: number;
    users: number;
    authorizedDevices: number;
    activeSessions: number;
  };
  activePlaybacks: Array<{
    sessionId: string;
    userId: number;
    username: string;
    itemType: string;
    itemId: number;
    title: string;
    mode: string;
    startedAt: string;
  }>;
  transcoding: {
    activeCount: number;
    jobs: Array<{
      id: string;
      mediaId: number;
      title: string;
      quality: string;
      hwAccel: string;
      startedAt: string;
      pid?: number;
    }>;
  };
}

export type AppSection =
  | 'home'
  | 'movies'
  | 'series'
  | 'music'
  | 'favorites'
  | 'photos'
  | 'videos'
  | 'livetv'
  | 'playlists'
  | 'channels'
  | 'dashboard'
  | 'libraries'
  | 'users'
  | 'announcements'
  | 'devices'
  | 'sessions'
  | 'transcoding'
  | 'network'
  | 'storage'
  | 'security'
  | 'backups'
  | 'diagnostics'
  | 'settings';
