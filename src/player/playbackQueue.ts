import type { PlaybackQueueItem } from '../types/zy';

export interface EpisodeQueueReference {
  media_file_id: number;
  title: string;
  season_number: number;
  episode_number: number;
  thumbnail_path?: string;
}

export function getNextQueueItem(
  queue: PlaybackQueueItem[],
  currentMediaId: number,
  nextEpisode?: EpisodeQueueReference | null
): PlaybackQueueItem | null {
  if (nextEpisode) {
    return queue.find((item) => item.id === nextEpisode.media_file_id) || {
      id: nextEpisode.media_file_id,
      title: nextEpisode.title,
      thumbnail_path: nextEpisode.thumbnail_path,
      media_type: 'episode',
    };
  }
  const currentIndex = queue.findIndex((item) => item.id === currentMediaId);
  return currentIndex >= 0 && currentIndex < queue.length - 1 ? queue[currentIndex + 1] : null;
}

export function getPreviousQueueItem(
  queue: PlaybackQueueItem[],
  currentMediaId: number,
  previousEpisode?: EpisodeQueueReference | null
): PlaybackQueueItem | null {
  if (previousEpisode) {
    return queue.find((item) => item.id === previousEpisode.media_file_id) || {
      id: previousEpisode.media_file_id,
      title: previousEpisode.title,
      thumbnail_path: previousEpisode.thumbnail_path,
      media_type: 'episode',
    };
  }
  const currentIndex = queue.findIndex((item) => item.id === currentMediaId);
  return currentIndex > 0 ? queue[currentIndex - 1] : null;
}
