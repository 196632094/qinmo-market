import { Category } from '../types';

export interface CategoryNode extends Category {
  depth: number;
  children: CategoryNode[];
}

const isChildOf = (category: Category, parentId: number | null) =>
  parentId === null ? category.parentId == null : String(category.parentId) === String(parentId);

// 按 parentId 组装分类树；用 visited 兜底，防止异常数据造成死循环
export const buildCategoryTree = (categories: Category[]): CategoryNode[] => {
  const visited = new Set<string>();
  const build = (parentId: number | null, depth: number): CategoryNode[] =>
    categories
      .filter(category => isChildOf(category, parentId) && !visited.has(String(category.id)))
      .map(category => {
        visited.add(String(category.id));
        return { ...category, depth, children: build(category.id, depth + 1) };
      });
  return build(null, 0);
};

// 先序展开成带缩进层级的列表，用于下拉框和侧边栏
export const flattenCategoryTree = (nodes: CategoryNode[]): CategoryNode[] =>
  nodes.flatMap(node => [node, ...flattenCategoryTree(node.children)]);

// 从顶级到自身的分类链，用于判断当前选中分类属于哪一级
export const categoryAncestors = (categories: Category[], name: string): Category[] => {
  const chain: Category[] = [];
  const seen = new Set<string>();
  let current = categories.find(category => category.name === name);
  while (current && !seen.has(String(current.id))) {
    seen.add(String(current.id));
    chain.unshift(current);
    current = current.parentId == null
      ? undefined
      : categories.find(category => String(category.id) === String(current!.parentId));
  }
  return chain;
};
