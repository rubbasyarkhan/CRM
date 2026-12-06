import {
  CheckCircle2,
  Eye,
  FileText,
  Package,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Contact, Deal, Product, Quote, QuoteLineItem } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import { formatCurrency } from '../utils.ts'

interface QuotesPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onChanged: (msg: string) => void
}

export function QuotesPage({
  refreshKey,
  onOpenRecord,
  onChanged,
}: QuotesPageProps) {
  const [tab, setTab] = useState<'quotes' | 'products'>('quotes')
  const [quotes, setQuotes] = useState<Quote[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [deals, setDeals] = useState<Deal[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [loading, setLoading] = useState(true)
  const [previewQuote, setPreviewQuote] = useState<Quote | null>(null)

  // New Quote modal state
  const [quoteModalOpen, setQuoteModalOpen] = useState(false)
  const [qTitle, setQTitle] = useState('')
  const [qDealId, setQDealId] = useState('')
  const [qContactId, setQContactId] = useState('')
  const [qDiscount, setQDiscount] = useState('0')
  const [qNotes, setQNotes] = useState('Net 30 terms. Includes priority onboarding and live Calendly/inbox setup.')
  const [qItems, setQItems] = useState<QuoteLineItem[]>([])

  // New Product modal state
  const [prodModalOpen, setProdModalOpen] = useState(false)
  const [pName, setPName] = useState('')
  const [pSku, setPSku] = useState('')
  const [pCategory, setPCategory] = useState('Software Subscription')
  const [pPrice, setPPrice] = useState('12000')
  const [pCycle, setPCycle] = useState<'monthly' | 'annual' | 'one_time'>('annual')
  const [pDesc, setPDesc] = useState('')

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [qRows, pRows, dRows, cRows] = await Promise.all([
          api.getQuotes(),
          api.getProducts(),
          api.getDeals(),
          api.getContacts(),
        ])
        if (active) {
          setQuotes(qRows)
          setProducts(pRows)
          setDeals(dRows)
          setContacts(cRows)
          if (pRows.length > 0 && qItems.length === 0) {
            setQItems([
              {
                product_id: pRows[0].id,
                name: pRows[0].name,
                quantity: 1,
                unit_price: pRows[0].unit_price,
              },
            ])
          }
        }
      } catch (err) {
        console.error('Failed to load quotes/products:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  async function handleAcceptQuote(q: Quote) {
    const updated = await api.updateQuoteStatus(q.id, 'accepted')
    setQuotes((prev) => prev.map((x) => (x.id === q.id ? updated : x)))
    if (previewQuote?.id === q.id) setPreviewQuote(updated)
    onChanged(
      `Quote ${q.quote_number} accepted! ${q.deal_id ? 'Linked deal automatically marked Closed Won.' : ''}`
    )
  }

  async function handleCreateQuote(e: React.FormEvent) {
    e.preventDefault()
    if (qItems.length === 0) return
    const selectedDeal = deals.find((d) => d.id === Number(qDealId))
    const resolvedContactId = qContactId
      ? Number(qContactId)
      : selectedDeal?.contact_id ?? null

    const created = await api.createQuote({
      title: qTitle,
      deal_id: qDealId ? Number(qDealId) : null,
      contact_id: resolvedContactId,
      company_id: selectedDeal?.company_id ?? null,
      items: qItems,
      discount_pct: Number(qDiscount) || 0,
      notes: qNotes,
      status: 'sent',
    })
    setQuotes((prev) => [created, ...prev])
    setQTitle('')
    setQuoteModalOpen(false)
    onChanged(`Proposal ${created.quote_number} (${formatCurrency(created.total)}) created`)
  }

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault()
    const created = await api.createProduct({
      name: pName,
      sku: pSku,
      category: pCategory,
      unit_price: Number(pPrice) || 0,
      billing_cycle: pCycle,
      description: pDesc,
    })
    setProducts((prev) => [...prev, created])
    setPName('')
    setPSku('')
    setPDesc('')
    setProdModalOpen(false)
    onChanged(`Added "${created.name}" to product catalog`)
  }

  const draftSubtotal = qItems.reduce((sum, it) => sum + it.quantity * it.unit_price, 0)
  const draftTotal = Math.round(draftSubtotal * (1 - (Number(qDiscount) || 0) / 100))

  const acceptedValue = quotes
    .filter((q) => q.status === 'accepted')
    .reduce((sum, q) => sum + q.total, 0)
  const openQuotesValue = quotes
    .filter((q) => q.status === 'sent' || q.status === 'draft')
    .reduce((sum, q) => sum + q.total, 0)

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Quotes & Product Catalog</h1>
          <p className="page-subtitle tabular">
            Open Proposals: <strong>{formatCurrency(openQuotesValue)}</strong> · Accepted Value:{' '}
            <strong>{formatCurrency(acceptedValue)}</strong> · Accepting a quote auto-closes the linked deal!
          </p>
        </div>
        <div className="page-actions">
          <div className="segmented-control">
            <button
              id="tab-cpq-quotes"
              type="button"
              className={`segmented-btn ${tab === 'quotes' ? 'active' : ''}`}
              onClick={() => setTab('quotes')}
            >
              <FileText size={14} />
              <span>Quotes ({quotes.length})</span>
            </button>
            <button
              id="tab-cpq-products"
              type="button"
              className={`segmented-btn ${tab === 'products' ? 'active' : ''}`}
              onClick={() => setTab('products')}
            >
              <Package size={14} />
              <span>Products ({products.length})</span>
            </button>
          </div>
          {tab === 'quotes' ? (
            <button
              id="btn-new-quote"
              type="button"
              className="btn btn-primary"
              onClick={() => setQuoteModalOpen(true)}
            >
              <Plus size={16} />
              <span>Create Quote</span>
            </button>
          ) : (
            <button
              id="btn-new-product"
              type="button"
              className="btn btn-primary"
              onClick={() => setProdModalOpen(true)}
            >
              <Plus size={16} />
              <span>Add Product</span>
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="card empty-state">Loading quotes and products...</div>
      ) : tab === 'quotes' ? (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Quote #</th>
                  <th>Proposal Title</th>
                  <th>Client & Deal</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>Valid Until</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.id} style={{ cursor: 'default' }}>
                    <td>
                      <code className="code-pill">{q.quote_number}</code>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{q.title}</div>
                      <div className="sub-text">
                        {q.items.length} line item{q.items.length === 1 ? '' : 's'}
                        {q.discount_pct > 0 ? ` · ${q.discount_pct}% discount` : ''}
                      </div>
                    </td>
                    <td>
                      {q.contact_id && q.contact_name ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: 0, color: 'var(--teal)', fontWeight: 600 }}
                          onClick={() => onOpenRecord({ type: 'contact', id: q.contact_id! })}
                        >
                          {q.contact_name}
                        </button>
                      ) : (
                        <span>{q.company_name || '—'}</span>
                      )}
                      {q.deal_title && <div className="sub-text">Deal: {q.deal_title}</div>}
                    </td>
                    <td className="tabular" style={{ fontWeight: 800, fontSize: 14.5 }}>
                      {formatCurrency(q.total)}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          q.status === 'accepted'
                            ? 'badge-emerald'
                            : q.status === 'sent'
                              ? 'badge-teal'
                              : q.status === 'declined'
                                ? 'badge-crimson'
                                : 'badge-neutral'
                        }`}
                      >
                        {q.status}
                      </span>
                    </td>
                    <td className="tabular">{q.valid_until}</td>
                    <td>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setPreviewQuote(q)}
                        >
                          <Eye size={13} />
                          <span>Preview</span>
                        </button>
                        {q.status !== 'accepted' && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleAcceptQuote(q)}
                          >
                            <CheckCircle2 size={13} />
                            <span>Accept & Win Deal</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          onClick={async () => {
                            await api.deleteQuote(q.id)
                            setQuotes((prev) => prev.filter((x) => x.id !== q.id))
                            onChanged('Quote deleted')
                          }}
                          title="Delete quote"
                        >
                          <Trash2 size={14} color="var(--text-muted)" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="integrations-grid">
          {products.map((p) => (
            <div key={p.id} className="card integration-card">
              <div className="integration-card-top">
                <div>
                  <h3 style={{ fontSize: 15 }}>{p.name}</h3>
                  <code className="sub-text">{p.sku}</code>
                </div>
                <span className="badge badge-neutral">{p.billing_cycle.replace('_', ' ')}</span>
              </div>
              <div className="tabular" style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)' }}>
                {formatCurrency(p.unit_price)}
              </div>
              <p className="integration-desc">{p.description || p.category}</p>
              <div className="integration-actions" style={{ justifyContent: 'space-between' }}>
                <span className="sub-text">{p.category}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={async () => {
                    await api.deleteProduct(p.id)
                    setProducts((prev) => prev.filter((x) => x.id !== p.id))
                    onChanged('Product removed')
                  }}
                  title="Delete product"
                >
                  <Trash2 size={14} color="var(--text-muted)" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CLIENT PROPOSAL PREVIEW MODAL */}
      {previewQuote && (
        <div className="modal-backdrop" onClick={() => setPreviewQuote(null)}>
          <div className="modal-panel" style={{ width: 'min(640px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h3>{previewQuote.title}</h3>
                  <span className="badge badge-teal">{previewQuote.quote_number}</span>
                </div>
                <div className="sub-text">
                  Prepared for {previewQuote.contact_name || previewQuote.company_name || 'Client'} · Valid until {previewQuote.valid_until}
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPreviewQuote(null)}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="table-wrap" style={{ border: '1px solid var(--border-subtle)', borderRadius: 8 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Qty</th>
                      <th>Unit Price</th>
                      <th style={{ textAlign: 'right' }}>Line Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewQuote.items.map((it, idx) => (
                      <tr key={idx} style={{ cursor: 'default' }}>
                        <td style={{ fontWeight: 600 }}>{it.name}</td>
                        <td className="tabular">{it.quantity}</td>
                        <td className="tabular">{formatCurrency(it.unit_price)}</td>
                        <td className="tabular" style={{ textAlign: 'right', fontWeight: 700 }}>
                          {formatCurrency(it.quantity * it.unit_price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div
                style={{
                  alignSelf: 'flex-end',
                  width: 260,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: 12,
                  borderRadius: 8,
                  background: 'var(--bg-surface-subtle)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span>Subtotal:</span>
                  <span className="tabular">{formatCurrency(previewQuote.subtotal)}</span>
                </div>
                {previewQuote.discount_pct > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--emerald)' }}>
                    <span>Discount ({previewQuote.discount_pct}%):</span>
                    <span className="tabular">
                      -{formatCurrency(previewQuote.subtotal - previewQuote.total)}
                    </span>
                  </div>
                )}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 16,
                    fontWeight: 800,
                    paddingTop: 6,
                    borderTop: '1px solid var(--border-subtle)',
                  }}
                >
                  <span>Total:</span>
                  <span className="tabular">{formatCurrency(previewQuote.total)}</span>
                </div>
              </div>

              {previewQuote.notes && (
                <div className="sub-text">
                  <strong>Terms & Notes:</strong> {previewQuote.notes}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setPreviewQuote(null)}>
                Close
              </button>
              {previewQuote.status !== 'accepted' && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleAcceptQuote(previewQuote)}
                >
                  <CheckCircle2 size={14} />
                  <span>Client Sign & Accept Quote</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CREATE QUOTE MODAL */}
      {quoteModalOpen && (
        <div className="modal-backdrop" onClick={() => setQuoteModalOpen(false)}>
          <div className="modal-panel" style={{ width: 'min(640px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Create Client Proposal / Quote</h3>
                <div className="sub-text">Select products, apply optional discount, and link to a Deal</div>
              </div>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setQuoteModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateQuote}>
              <div className="modal-body">
                <div className="form-field">
                  <label>Proposal Title *</label>
                  <input
                    className="input"
                    required
                    value={qTitle}
                    onChange={(e) => setQTitle(e.target.value)}
                    placeholder="Solstice Energy — Annual Growth Suite Proposal"
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Link to Open Deal</label>
                    <select
                      className="select"
                      value={qDealId}
                      onChange={(e) => setQDealId(e.target.value)}
                    >
                      <option value="">— Optional —</option>
                      {deals
                        .filter((d) => d.stage !== 'closed_won' && d.stage !== 'closed_lost')
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.title} ({formatCurrency(d.amount)})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Primary Contact</label>
                    <select
                      className="select"
                      value={qContactId}
                      onChange={(e) => setQContactId(e.target.value)}
                    >
                      <option value="">Auto from Deal / Select...</option>
                      {contacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.first_name} {c.last_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>
                      LINE ITEMS
                    </label>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        const first = products[0]
                        setQItems((prev) => [
                          ...prev,
                          {
                            product_id: first?.id ?? null,
                            name: first?.name ?? 'Custom Service',
                            quantity: 1,
                            unit_price: first?.unit_price ?? 5000,
                          },
                        ])
                      }}
                    >
                      <Plus size={12} /> Add Item
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {qItems.map((item, idx) => (
                      <div
                        key={idx}
                        style={{ display: 'grid', gridTemplateColumns: '1fr 75px 120px auto', gap: 8, alignItems: 'center' }}
                      >
                        <select
                          className="select"
                          value={item.product_id ?? ''}
                          onChange={(e) => {
                            const prod = products.find((p) => p.id === Number(e.target.value))
                            if (!prod) return
                            setQItems((prev) =>
                              prev.map((x, i) =>
                                i === idx
                                  ? {
                                      product_id: prod.id,
                                      name: prod.name,
                                      quantity: x.quantity,
                                      unit_price: prod.unit_price,
                                    }
                                  : x
                              )
                            )
                          }}
                        >
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <input
                          className="input tabular"
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) =>
                            setQItems((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, quantity: Math.max(1, Number(e.target.value)) } : x
                              )
                            )
                          }
                        />
                        <input
                          className="input tabular"
                          type="number"
                          min={0}
                          value={item.unit_price}
                          onChange={(e) =>
                            setQItems((prev) =>
                              prev.map((x, i) =>
                                i === idx ? { ...x, unit_price: Number(e.target.value) } : x
                              )
                            )
                          }
                        />
                        {qItems.length > 1 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            onClick={() => setQItems((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Bundle Discount (%)</label>
                    <input
                      className="input tabular"
                      type="number"
                      min={0}
                      max={100}
                      value={qDiscount}
                      onChange={(e) => setQDiscount(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Calculated Total</label>
                    <div
                      className="tabular"
                      style={{
                        padding: '8px 12px',
                        borderRadius: 6,
                        background: 'var(--emerald-soft)',
                        color: '#00664d',
                        fontWeight: 800,
                        fontSize: 16,
                      }}
                    >
                      {formatCurrency(draftTotal)}
                    </div>
                  </div>
                </div>

                <div className="form-field">
                  <label>Proposal Terms & Notes</label>
                  <input
                    className="input"
                    value={qNotes}
                    onChange={(e) => setQNotes(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setQuoteModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save & Send Proposal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD PRODUCT MODAL */}
      {prodModalOpen && (
        <div className="modal-backdrop" onClick={() => setProdModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Add Product to Catalog</h3>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setProdModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateProduct}>
              <div className="modal-body">
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Product Name *</label>
                    <input
                      className="input"
                      required
                      value={pName}
                      onChange={(e) => setPName(e.target.value)}
                      placeholder="AI Lead Enrichment Add-On"
                    />
                  </div>
                  <div className="form-field">
                    <label>SKU</label>
                    <input
                      className="input"
                      value={pSku}
                      onChange={(e) => setPSku(e.target.value)}
                      placeholder="PCRM-AI-ADDON"
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Unit Price (USD) *</label>
                    <input
                      className="input tabular"
                      type="number"
                      min={0}
                      required
                      value={pPrice}
                      onChange={(e) => setPPrice(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Billing Cycle</label>
                    <select
                      className="select"
                      value={pCycle}
                      onChange={(e) => setPCycle(e.target.value as 'annual')}
                    >
                      <option value="annual">Annual</option>
                      <option value="monthly">Monthly</option>
                      <option value="one_time">One-Time</option>
                    </select>
                  </div>
                </div>
                <div className="form-field">
                  <label>Category</label>
                  <input
                    className="input"
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label>Description</label>
                  <textarea
                    className="textarea"
                    rows={2}
                    value={pDesc}
                    onChange={(e) => setPDesc(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setProdModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
