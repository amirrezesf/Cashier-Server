import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { Combobox } from 'glisse';
import { apiGet, apiRequest, buildQueryString } from '../../lib/api.ts';
import type { Party, PartyType, Product } from '../../../../shared/types.ts';

const ALLOW_ALL_SERVER_RESULTS = () => true;

interface PartySearchSelectProps {
  value: string;
  onValueChange: (value: string, party: Party | null) => void;
  partyType?: PartyType;
  activeOnly?: boolean;
  emptyOptionLabel?: string;
  placeholder?: string;
  emptyText?: string;
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  className?: string;
}

export const PartySearchSelect = forwardRef<HTMLInputElement, PartySearchSelectProps>(
  function PartySearchSelect(
    {
      value,
      onValueChange,
      partyType,
      activeOnly = false,
      emptyOptionLabel,
      placeholder = 'جستجوی نام، کد یا تلفن...',
      emptyText = 'طرف حسابی یافت نشد',
      size,
      disabled,
      className,
    },
    ref
  ) {
    const [query, setQuery] = useState('');
    const [options, setOptions] = useState<Party[]>([]);
    const [selectedParty, setSelectedParty] = useState<Party | null>(null);
    const reqSeqRef = useRef(0);

    // Debounced server-side search so parties beyond the first 100 are always reachable
    useEffect(() => {
      const seq = ++reqSeqRef.current;
      const timer = setTimeout(() => {
        const qs = buildQueryString({
          page: 1,
          pageSize: 25,
          search: query.trim() || undefined,
          type: partyType,
          activeOnly: activeOnly ? 'true' : undefined,
        });
        apiGet(`/api/parties${qs}`)
          .then((res) => {
            if (reqSeqRef.current !== seq) return;
            setOptions(res.items);
          })
          .catch(() => {
            // Preserve previous options on transient error
          });
      }, query ? 180 : 0);
      return () => clearTimeout(timer);
    }, [query, partyType, activeOnly]);

    // Hydrate selected party label if value is set (e.g. editing or deep link) and not yet in options
    useEffect(() => {
      if (!value) {
        setSelectedParty(null);
        return;
      }
      const inOpts = options.find((p) => String(p.id) === value);
      if (inOpts) {
        setSelectedParty(inOpts);
        return;
      }
      if (selectedParty && String(selectedParty.id) === value) return;
      let cancelled = false;
      apiRequest<Party>(`/api/parties/${encodeURIComponent(value)}`)
        .then((p) => {
          if (!cancelled) setSelectedParty(p);
        })
        .catch(() => {
          // ignore
        });
      return () => {
        cancelled = true;
      };
    }, [value, options, selectedParty]);

    const items = useMemo(() => {
      const map = new Map<string, Party>();
      if (selectedParty) map.set(String(selectedParty.id), selectedParty);
      for (const p of options) map.set(String(p.id), p);

      const list: Array<{ value: string; label: string }> = [];
      if (emptyOptionLabel !== undefined) {
        list.push({ value: '', label: emptyOptionLabel });
      }
      for (const p of map.values()) {
        const suffix = p.mobile ? ` — ${p.mobile}` : p.code ? ` (${p.code})` : '';
        list.push({ value: String(p.id), label: `${p.fullName}${suffix}` });
      }
      return list;
    }, [options, selectedParty, emptyOptionLabel]);

    return (
      <Combobox
        ref={ref}
        size={size}
        disabled={disabled}
        className={className}
        items={items}
        filter={ALLOW_ALL_SERVER_RESULTS}
        value={value === '' ? (emptyOptionLabel !== undefined ? '' : null) : value}
        onValueChange={(nextVal) => {
          const val = nextVal ?? '';
          if (!val) {
            setSelectedParty(null);
            setQuery('');
            onValueChange('', null);
            return;
          }
          const found =
            options.find((p) => String(p.id) === val) ||
            (selectedParty && String(selectedParty.id) === val ? selectedParty : null);
          setSelectedParty(found);
          setQuery('');
          onValueChange(val, found);
        }}
        onInputValueChange={setQuery}
        placeholder={placeholder}
        empty={emptyText}
      />
    );
  }
);

interface ProductSearchSelectProps {
  value: string;
  onValueChange: (value: string, product: Product | null) => void;
  emptyOptionLabel?: string;
  placeholder?: string;
  emptyText?: string;
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  className?: string;
}

export const ProductSearchSelect = forwardRef<HTMLInputElement, ProductSearchSelectProps>(
  function ProductSearchSelect(
    {
      value,
      onValueChange,
      emptyOptionLabel,
      placeholder = 'جستجوی نام، کد (SKU) یا بارکد...',
      emptyText = 'کالایی یافت نشد',
      size,
      disabled,
      className,
    },
    ref
  ) {
    const [query, setQuery] = useState('');
    const [options, setOptions] = useState<Product[]>([]);
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
    const reqSeqRef = useRef(0);

    // Debounced server-side search so products beyond the first 100 are always reachable
    useEffect(() => {
      const seq = ++reqSeqRef.current;
      const timer = setTimeout(() => {
        const qs = buildQueryString({
          page: 1,
          pageSize: 25,
          search: query.trim() || undefined,
        });
        apiGet(`/api/products${qs}`)
          .then((res) => {
            if (reqSeqRef.current !== seq) return;
            setOptions(res.items);
          })
          .catch(() => {
            // Preserve previous options on transient error
          });
      }, query ? 180 : 0);
      return () => clearTimeout(timer);
    }, [query]);

    // Hydrate selected product label if value is set and not yet in options
    useEffect(() => {
      if (!value) {
        setSelectedProduct(null);
        return;
      }
      const inOpts = options.find((p) => String(p.id) === value);
      if (inOpts) {
        setSelectedProduct(inOpts);
        return;
      }
      if (selectedProduct && String(selectedProduct.id) === value) return;
      let cancelled = false;
      apiRequest<{ product: Product }>(`/api/products/${encodeURIComponent(value)}`)
        .then((res) => {
          if (!cancelled) setSelectedProduct(res.product);
        })
        .catch(() => {
          // ignore
        });
      return () => {
        cancelled = true;
      };
    }, [value, options, selectedProduct]);

    const items = useMemo(() => {
      const map = new Map<string, Product>();
      if (selectedProduct) map.set(String(selectedProduct.id), selectedProduct);
      for (const p of options) map.set(String(p.id), p);

      const list: Array<{ value: string; label: string }> = [];
      if (emptyOptionLabel !== undefined) {
        list.push({ value: '', label: emptyOptionLabel });
      }
      for (const p of map.values()) {
        list.push({ value: String(p.id), label: `${p.sku} — ${p.name}` });
      }
      return list;
    }, [options, selectedProduct, emptyOptionLabel]);

    return (
      <Combobox
        ref={ref}
        size={size}
        disabled={disabled}
        className={className}
        items={items}
        filter={ALLOW_ALL_SERVER_RESULTS}
        value={value === '' ? (emptyOptionLabel !== undefined ? '' : null) : value}
        onValueChange={(nextVal) => {
          const val = nextVal ?? '';
          if (!val) {
            setSelectedProduct(null);
            setQuery('');
            onValueChange('', null);
            return;
          }
          const found =
            options.find((p) => String(p.id) === val) ||
            (selectedProduct && String(selectedProduct.id) === val ? selectedProduct : null);
          setSelectedProduct(found);
          setQuery('');
          onValueChange(val, found);
        }}
        onInputValueChange={setQuery}
        placeholder={placeholder}
        empty={emptyText}
      />
    );
  }
);
