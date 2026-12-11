export interface DetectedLinkInfo {
  platform:
    | 'TikTok'
    | 'YouTube'
    | 'Instagram'
    | 'Facebook'
    | 'X (Twitter)'
    | 'Vimeo'
    | 'Twitch'
    | 'Dailymotion'
    | 'Direct Video'
    | 'Web';
  suggestedType: 'video_link' | 'website' | 'direct_link';
  isVideoPlatform: boolean;
  embedUrl?: string;
  isDirectVideoFile: boolean;
  appContexts: {
    ios: string[];
    android: string[];
    desktop: string[];
  };
}

export function detectUrlPlatform(rawUrl: string): DetectedLinkInfo {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      platform: 'Web',
      suggestedType: 'website',
      isVideoPlatform: false,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['Safari Mobile', 'Chrome iOS'],
        android: ['Chrome Mobile', 'Samsung Internet'],
        desktop: ['Desktop Chrome', 'Desktop Edge'],
      },
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const full = rawUrl.toLowerCase();
  const path = parsed.pathname;

  if (/\.(mp4|webm|ogg|m4v|mov)(\?|$)/i.test(path)) {
    return {
      platform: 'Direct Video',
      suggestedType: 'video_link',
      isVideoPlatform: true,
      embedUrl: rawUrl,
      isDirectVideoFile: true,
      appContexts: {
        ios: ['Safari Media Player', 'Chrome iOS Player'],
        android: ['Android Media Player', 'Chrome Mobile Player'],
        desktop: ['Desktop HTML5 Player', 'Edge Media Player'],
      },
    };
  }

  if (host.includes('tiktok.com')) {
    const idMatch = /\/video\/(\d+)/i.exec(path);
    const embedUrl = idMatch?.[1]
      ? `https://www.tiktok.com/embed/v2/${idMatch[1]}?autoplay=1`
      : undefined;
    return {
      platform: 'TikTok',
      suggestedType: 'video_link',
      isVideoPlatform: true,
      embedUrl,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['TikTok App (iOS)', 'Safari iOS', 'Chrome iOS'],
        android: ['TikTok App (Android)', 'TikTok Lite (Android)', 'Chrome Mobile'],
        desktop: ['TikTok Web (Chrome)', 'TikTok Web (Edge)', 'TikTok Web (Firefox)'],
      },
    };
  }

  if (host === 'youtu.be' || host.includes('youtube.com')) {
    let videoId: string | null = null;
    if (host === 'youtu.be') {
      videoId = path.split('/').filter(Boolean)[0] ?? null;
    } else if (path.startsWith('/shorts/')) {
      videoId = path.split('/')[2] ?? null;
    } else if (path.startsWith('/embed/')) {
      videoId = path.split('/')[2] ?? null;
    } else {
      videoId = parsed.searchParams.get('v');
    }
    const embedUrl = videoId
      ? `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=1&playsinline=1&rel=0`
      : undefined;
    return {
      platform: 'YouTube',
      suggestedType: 'video_link',
      isVideoPlatform: true,
      embedUrl,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['YouTube App (iOS)', 'Safari iOS', 'Chrome iOS'],
        android: ['YouTube App (Android)', 'Chrome Mobile', 'Samsung Internet'],
        desktop: ['YouTube Web (Chrome)', 'YouTube Web (Edge)', 'YouTube Web (Firefox)'],
      },
    };
  }

  if (host.includes('instagram.com')) {
    const isReelOrPost = /\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i.exec(path);
    const embedUrl = isReelOrPost
      ? `https://www.instagram.com/${isReelOrPost[1] === 'reels' ? 'reel' : isReelOrPost[1]}/${isReelOrPost[2]}/embed/`
      : undefined;
    return {
      platform: 'Instagram',
      suggestedType: isReelOrPost ? 'video_link' : 'website',
      isVideoPlatform: Boolean(isReelOrPost),
      embedUrl,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['Instagram App (iOS)', 'Safari iOS'],
        android: ['Instagram App (Android)', 'Chrome Mobile'],
        desktop: ['Instagram Web (Chrome)', 'Instagram Web (Edge)'],
      },
    };
  }

  if (host.includes('facebook.com') || host === 'fb.watch') {
    const isVideo = host === 'fb.watch' || /\/(reel|watch|videos)\b/i.test(full);
    const embedUrl = isVideo
      ? `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(rawUrl)}&show_text=false&autoplay=1&mute=1`
      : undefined;
    return {
      platform: 'Facebook',
      suggestedType: isVideo ? 'video_link' : 'website',
      isVideoPlatform: isVideo,
      embedUrl,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['Facebook App (iOS)', 'Safari iOS'],
        android: ['Facebook App (Android)', 'Chrome Mobile'],
        desktop: ['Facebook Web (Chrome)', 'Facebook Web (Edge)'],
      },
    };
  }

  if (host.includes('vimeo.com')) {
    const idMatch = /\/(\d+)/.exec(path);
    return {
      platform: 'Vimeo',
      suggestedType: 'video_link',
      isVideoPlatform: true,
      embedUrl: idMatch?.[1] ? `https://player.vimeo.com/video/${idMatch[1]}?autoplay=1&muted=1` : undefined,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['Vimeo App (iOS)', 'Safari iOS'],
        android: ['Vimeo App (Android)', 'Chrome Mobile'],
        desktop: ['Vimeo Player (Chrome)', 'Vimeo Player (Firefox)'],
      },
    };
  }

  if (host.includes('dailymotion.com') || host === 'dai.ly') {
    const idMatch = host === 'dai.ly' ? /\/([A-Za-z0-9]+)/.exec(path) : /\/video\/([A-Za-z0-9]+)/.exec(path);
    return {
      platform: 'Dailymotion',
      suggestedType: 'video_link',
      isVideoPlatform: true,
      embedUrl: idMatch?.[1]
        ? `https://www.dailymotion.com/embed/video/${idMatch[1]}?autoplay=1&mute=1`
        : undefined,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['Dailymotion App (iOS)', 'Safari iOS'],
        android: ['Dailymotion App (Android)', 'Chrome Mobile'],
        desktop: ['Dailymotion Web (Chrome)', 'Dailymotion Web (Edge)'],
      },
    };
  }

  if (host.includes('twitch.tv')) {
    return {
      platform: 'Twitch',
      suggestedType: 'video_link',
      isVideoPlatform: true,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['Twitch App (iOS)', 'Safari iOS'],
        android: ['Twitch App (Android)', 'Chrome Mobile'],
        desktop: ['Twitch Web (Chrome)', 'Twitch Web (Edge)'],
      },
    };
  }

  if (host === 'x.com' || host.includes('twitter.com')) {
    const isVideo = /\/status\/\d+/i.test(path);
    return {
      platform: 'X (Twitter)',
      suggestedType: isVideo ? 'video_link' : 'website',
      isVideoPlatform: isVideo,
      isDirectVideoFile: false,
      appContexts: {
        ios: ['X App (iOS)', 'Safari iOS'],
        android: ['X App (Android)', 'Chrome Mobile'],
        desktop: ['X Web (Chrome)', 'X Web (Firefox)'],
      },
    };
  }

  return {
    platform: 'Web',
    suggestedType: 'website',
    isVideoPlatform: false,
    isDirectVideoFile: false,
    appContexts: {
      ios: ['Safari Mobile', 'Chrome iOS'],
      android: ['Chrome Mobile', 'Samsung Internet'],
      desktop: ['Desktop Chrome', 'Desktop Edge', 'Desktop Firefox'],
    },
  };
}

export function pickAppContextForDevice(
  detected: DetectedLinkInfo,
  os: string,
  browser: string,
  slotIndex: number,
): { appContext: string; userAgentSuffix: string } {
  const isIos = os === 'iOS';
  const isAndroid = os === 'Android';
  const list = isIos
    ? detected.appContexts.ios
    : isAndroid
    ? detected.appContexts.android
    : detected.appContexts.desktop;

  const chosen = list[slotIndex % list.length] ?? browser;

  let userAgentSuffix = '';
  if (chosen.includes('TikTok App (iOS)')) {
    userAgentSuffix = ' BytedanceWebview/d8a21c6 musical_ly_36.2.0 JsSdk/2.0';
  } else if (chosen.includes('TikTok App (Android)') || chosen.includes('TikTok Lite')) {
    userAgentSuffix = ' com.zhiliaoapp.musically/2023602040 (Linux; U; Android 14)';
  } else if (chosen.includes('YouTube App')) {
    userAgentSuffix = ' com.google.android.youtube/19.45.36';
  } else if (chosen.includes('Instagram App')) {
    userAgentSuffix = ' Instagram 352.0.0.29.98';
  } else if (chosen.includes('Facebook App')) {
    userAgentSuffix = ' [FBAN/FB4A;FBAV/485.0.0.42.112;]';
  }

  return { appContext: chosen, userAgentSuffix };
}
