import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export interface CatalogFilter {
  category: string;
  platform: string;
  sort: string;
}

const DEFAULT_FILTER: CatalogFilter = { category: '全部', platform: '全部', sort: '' };
const STORAGE_KEY = 'yysc_catalog_filter';

interface CatalogFilterContextType {
  filter: CatalogFilter;
  setFilter: (patch: Partial<CatalogFilter>) => void;
  resetFilter: () => void;
  isFiltered: boolean;
}

const CatalogFilterContext = createContext<CatalogFilterContextType>({
  filter: DEFAULT_FILTER,
  setFilter: () => {},
  resetFilter: () => {},
  isFiltered: false,
});

// 首页和筛选页共用同一份筛选条件，存在 sessionStorage 里，返回首页不丢
export const CatalogFilterProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [filter, setFilterState] = useState<CatalogFilter>(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) return { ...DEFAULT_FILTER, ...JSON.parse(saved) };
      // 兼容旧版本分开存的两个键
      const category = sessionStorage.getItem('yysc_active_cat');
      const platform = sessionStorage.getItem('yysc_active_platform');
      return { ...DEFAULT_FILTER, ...(category ? { category } : {}), ...(platform ? { platform } : {}) };
    } catch {
      return DEFAULT_FILTER;
    }
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(filter));
    } catch {
      // 无痕模式下写不进去也不影响使用
    }
  }, [filter]);

  const setFilter = useCallback((patch: Partial<CatalogFilter>) => setFilterState(prev => ({ ...prev, ...patch })), []);
  const resetFilter = useCallback(() => setFilterState(DEFAULT_FILTER), []);
  const isFiltered = filter.category !== DEFAULT_FILTER.category || filter.platform !== DEFAULT_FILTER.platform || filter.sort !== DEFAULT_FILTER.sort;
  const value = useMemo(() => ({ filter, setFilter, resetFilter, isFiltered }), [filter, setFilter, resetFilter, isFiltered]);

  return (
    <CatalogFilterContext.Provider value={value}>
      {children}
    </CatalogFilterContext.Provider>
  );
};

export const useCatalogFilter = () => useContext(CatalogFilterContext);
