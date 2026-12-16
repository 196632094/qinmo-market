import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';
import type { Category } from '../types';
import { buildCategoryTree, type CategoryNode } from '../utils/categories';

const easeOut = [0.22, 1, 0.36, 1] as const;

interface CategoryTreeProps {
  categories: Category[];
  value: string;
  onChange: (value: string) => void;
  /** 选项值的取值字段：默认用分类名（应用分类按名称归属），上级分类选择需要按分类 id 绑定，避免重名/取值错位 */
  valueField?: 'name' | 'id';
  includeAll?: boolean;
  leadingOptions?: { value: string; label: string }[];
}

interface TreeNodeProps {
  node: CategoryNode;
  value: string;
  onChange: (value: string) => void;
  valueField: 'name' | 'id';
  expandedIds: string[];
  onToggle: (id: string) => void;
}

const TreeNode: React.FC<TreeNodeProps> = ({ node, value, onChange, valueField, expandedIds, onToggle }) => {
  const nodeValue = valueField === 'id' ? String(node.id) : node.name;
  const selected = value === nodeValue;
  const hasChildren = node.children.length > 0;
  const expanded = expandedIds.includes(String(node.id));

  return (
    <div>
      <div className="flex items-center gap-1" style={{ paddingLeft: `${node.depth * 16}px` }}>
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggle(String(node.id))}
            aria-expanded={expanded}
            aria-label={`${expanded ? '收起' : '展开'}「${node.name}」的子分类`}
            className="rounded-lg p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-primary dark:hover:bg-gray-700"
          >
            <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${expanded ? '' : '-rotate-90'}`} />
          </button>
        ) : (
          <span className="w-6 shrink-0" />
        )}
        <button
          type="button"
          onClick={() => onChange(nodeValue)}
          aria-pressed={selected}
          className={`flex flex-1 items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors ${selected ? 'bg-primary/10 text-primary' : 'text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700/60'}`}
        >
          <span className="flex-1 truncate">{node.name}</span>
          {selected && <Check className="h-4 w-4 shrink-0" />}
        </button>
      </div>
      <AnimatePresence initial={false}>
        {hasChildren && expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: easeOut }}
            className="overflow-hidden"
          >
            {node.children.map(child => (
              <TreeNode key={child.id} node={child} value={value} onChange={onChange} valueField={valueField} expandedIds={expandedIds} onToggle={onToggle} />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// 分类树：子分类默认全部收起，只有点箭头才展开
const CategoryTree: React.FC<CategoryTreeProps> = ({ categories, value, onChange, valueField = 'name', includeAll = false, leadingOptions = [] }) => {
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const tree = useMemo(() => buildCategoryTree(categories), [categories]);
  const toggle = (id: string) => setExpandedIds(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);

  return (
    <div className="space-y-0.5">
      {leadingOptions.map(option => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors ${active ? 'bg-primary/10 text-primary' : 'text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700/60'}`}
          >
            <span className="flex-1 truncate">{option.label}</span>
            {active && <Check className="h-4 w-4 shrink-0" />}
          </button>
        );
      })}
      {includeAll && (
        <button
          type="button"
          onClick={() => onChange('全部')}
          aria-pressed={value === '全部'}
          className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors ${value === '全部' ? 'bg-primary/10 text-primary' : 'text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-700/60'}`}
        >
          <span className="flex-1 truncate">全部</span>
          {value === '全部' && <Check className="h-4 w-4 shrink-0" />}
        </button>
      )}
      {tree.map(node => (
        <TreeNode key={node.id} node={node} value={value} onChange={onChange} valueField={valueField} expandedIds={expandedIds} onToggle={toggle} />
      ))}
    </div>
  );
};

export default CategoryTree;
