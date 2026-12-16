import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  BUILTIN_PACKAGES,
  BUILTIN_TOLERANCES,
  BUILTIN_TYPES,
} from '../types/inventory';
import { FIELD_LIMITS } from '../utils/validation';

interface DictionariesViewProps {
  customTypes: string[];
  customPackages: string[];
  customTolerances: string[];
  onAddType: (val: string) => Promise<void>;
  onRemoveType: (val: string) => Promise<void>;
  onAddPackage: (val: string) => Promise<void>;
  onRemovePackage: (val: string) => Promise<void>;
  onAddTolerance: (val: string) => Promise<void>;
  onRemoveTolerance: (val: string) => Promise<void>;
}

interface SectionConfig {
  title: string;
  subtitle: string;
  placeholder: string;
  builtins: string[];
  customs: string[];
  maxLen: number;
  isMono?: boolean;
  onAdd: (val: string) => Promise<void>;
  onRemove: (val: string) => Promise<void>;
}

function DictionarySection({
  title,
  subtitle,
  placeholder,
  builtins,
  customs,
  maxLen,
  isMono,
  onAdd,
  onRemove,
}: SectionConfig) {
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const val = input.trim();
    if (!val) return;
    setSaving(true);
    try {
      await onAdd(val.slice(0, maxLen));
      setInput('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white dark:bg-[#141D29] border border-slate-200 dark:border-[#233044] rounded-xl p-6 space-y-5">
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">{title}</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2.5">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={placeholder}
          maxLength={maxLen}
          className={`flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B1117] border border-slate-300 dark:border-[#2B3B52] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[var(--accent-bg)] ${
            isMono ? 'font-mono-tabular' : ''
          }`}
        />
        <button
          type="submit"
          disabled={saving || !input.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg btn-accent text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>添加</span>
        </button>
      </form>

      <div className="space-y-4 pt-1">
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            自定义扩展 ({customs.length})
          </div>
          {customs.length === 0 ? (
            <p className="text-xs text-slate-500">暂无自定义条目，请在上方输入框添加。</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {customs.map((item) => (
                <div
                  key={item}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-accent-soft border border-accent text-xs text-accent font-medium"
                >
                  <span className={`truncate ${isMono ? 'font-mono-tabular' : ''}`}>
                    {item}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemove(item)}
                    aria-label={`删除 ${item}`}
                    className="text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-[#233044]">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            系统内置预设 ({builtins.length})
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
            {builtins.map((item, idx) => (
              <span
                key={item}
                className={isMono ? 'font-mono-tabular' : ''}
              >
                {item}
                {idx < builtins.length - 1 && (
                  <span className="ml-4 text-slate-300 dark:text-slate-600" aria-hidden="true">
                    /
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function DictionariesView({
  customTypes,
  customPackages,
  customTolerances,
  onAddType,
  onRemoveType,
  onAddPackage,
  onRemovePackage,
  onAddTolerance,
  onRemoveTolerance,
}: DictionariesViewProps) {
  return (
    <div className="space-y-6">
      <DictionarySection
        title="元件类型字典"
        subtitle="包含贴片电容、贴片电阻、贴片二极管等基础分类，可随时新增常用器件类型"
        placeholder="输入自定义元件类型，如：贴片钽电容、光耦、TVS二极管"
        builtins={BUILTIN_TYPES}
        customs={customTypes}
        maxLen={FIELD_LIMITS.typeMax}
        onAdd={onAddType}
        onRemove={onRemoveType}
      />

      <DictionarySection
        title="元件封装字典"
        subtitle="包含 0603、0805、0204 等常规 SMD 封装，支持补充非标或专用 IC 封装"
        placeholder="输入自定义封装规格，如：QFN-32、DFN2020、TO-252"
        builtins={BUILTIN_PACKAGES}
        customs={customPackages}
        maxLen={FIELD_LIMITS.packageMax}
        isMono
        onAdd={onAddPackage}
        onRemove={onRemovePackage}
      />

      <DictionarySection
        title="元件精度 / 材质字典"
        subtitle="用于标记电阻阻值容差（如 ±1%）或电容介质等级（如 C0G/NP0、X7R）"
        placeholder="输入自定义精度，如：±0.25%、X7S、±5ppm"
        builtins={BUILTIN_TOLERANCES}
        customs={customTolerances}
        maxLen={FIELD_LIMITS.toleranceMax}
        isMono
        onAdd={onAddTolerance}
        onRemove={onRemoveTolerance}
      />
    </div>
  );
}
