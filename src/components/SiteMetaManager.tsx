import React, { useEffect } from 'react';
import axios from 'axios';
import { appPath, getApiUrl, getAssetUrl } from '../utils/api';
import { SITE_NAME } from '../utils/siteBrand';
import { SiteSettings } from '../types';

const SiteMetaManager: React.FC = () => {
  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const API_URL = getApiUrl();
        const res = await axios.get<SiteSettings>(`${API_URL}/settings`);
        const settings = res.data;

        // Update Title
        // 只在首页接管标题，详情页的标题由 AppDetail 按应用名设置
        if (window.location.pathname === appPath('/')) {
          document.title = settings.title || SITE_NAME;
        }

        // Update Favicon
        if (settings.logo) {
          const logoUrl = getAssetUrl(settings.logo);
          
          let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
          if (!link) {
            link = document.createElement('link');
            link.rel = 'icon';
            document.head.appendChild(link);
          }
          link.href = logoUrl;
          // Clear type to let browser detect from file extension/content
          link.removeAttribute('type');
        }
      } catch (err) {
        console.error('Failed to fetch site settings for meta:', err);
      }
    };

    fetchSettings();
  }, []);

  return null;
};

export default SiteMetaManager;
