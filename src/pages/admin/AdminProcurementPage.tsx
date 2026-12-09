import { useEffect, useState, FormEvent } from 'react';
import PersonSelect from '../../components/PersonSelect';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { ShoppingCart, Check, X, Package, Truck, FileText, Eye, ExternalLink, Plus } from 'lucide-react';
import {
  PageHeader,
  Button,
  Select,
  TableContainer,
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  StatusBadge,
  EmptyState,
  Input,
  Textarea,
  Modal,
  Alert,
  StatCard,
  FilterBar,
  DetailSection,
  DetailRow,
} from '../../components/ui';
import ProcurementApproveModal from '../../components/ProcurementApproveModal';
import { PurchaseRequestFilePicker, PurchaseRequestFileList, uploadPurchaseRequestFiles } from '../../components/PurchaseRequestFiles';

interface PurchaseRequest {
  id: string;
  item_name: string;
  category: string;
  quantity: number;
  purpose: string;
  estimated_cost: number;
  vendor_name?: string;
  link?: string;
  manufacturer_part_no?: string;
  volume?: string;
  duration_of_consumption?: string;
  project_code?: string;
  status: string;
  requested_by: string;
  rejection_reason: string | null;
  approved_by?: string;
  approved_at?: string;
  attachment_url?: string;
  created_at: string;
  updated_at: string;
  user_profiles: {
    full_name: string;
    email?: string;
    department?: string;
  };
  approver_name?: string;
}

interface ProcurementDetails {
  id?: string;
  approved_cost: number | null;
  vendor_contact: string;
  po_number: string;
  order_date: string;
  expected_delivery_date: string;
  dispatch_date: string;
  tracking_id: string;
  remarks: string;
}

export default function AdminProcurementPage() {
  const { profile, hasPermission } = useAuth();
  const [requests, setRequests] = useState<PurchaseRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRequest, setSelectedRequest] = useState<PurchaseRequest | null>(null);
  const [approvingRequest, setApprovingRequest] = useState<PurchaseRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [showProcurementModal, setShowProcurementModal] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [newStatus, setNewStatus] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [filters, setFilters] = useState({ search: '', user: '', date: '', sortBy: 'newest' });
  const [formData, setFormData] = useState({
    item_name: '',
    category: 'Chemicals',
    quantity: 1,
    purpose: '',
    estimated_cost: '',
    vendor_name: '',
    link: '',
    manufacturer_part_no: '',
    volume: '',
    duration_of_consumption: '',
    project_code: '',
  });

  const [procurementDetails, setProcurementDetails] = useState<ProcurementDetails>({
    approved_cost: null,
    vendor_contact: '',
    po_number: '',
    order_date: '',
    expected_delivery_date: '',
    dispatch_date: '',
    tracking_id: '',
    remarks: '',
  });

  useEffect(() => {
    fetchRequests();
  }, []);

  const fetchRequests = async () => {
    setLoading(true);
    setError('');

    // Members without view_procurement only get their own requests, via the self-service
    // endpoint — the admin endpoint (all requests, cross-user) is RBAC-restricted to elevated roles.
    const endpoint = hasPermission('view_procurement') ? '/api/admin/purchase-requests' : '/api/purchase-requests';
    const { data, error: fetchError } = await api.get(endpoint, { order: 'created_at', ascending: 'false' });

    if (fetchError) {
      console.error('Error fetching purchase requests:', fetchError);
      setError(`Failed to load purchase requests: ${typeof fetchError === 'string' ? fetchError : fetchError.message}`);
      setRequests([]);
    } else if (data) {
      setRequests(data);
    }

    setLoading(false);
  };

  const handleCreateRequest = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setSuccess('');

    const canApprove = hasPermission('approve_procurement');
    const status = canApprove ? 'approved' : 'submitted';
    const approved_at = canApprove ? new Date().toISOString() : undefined;
    const successMsg = canApprove 
      ? 'Purchase request created and auto-approved successfully!' 
      : 'Purchase request created successfully!';

    try {
      const endpoint = hasPermission('view_procurement') ? '/api/admin/purchase-requests' : '/api/purchase-requests';
      const { data: created, error: insertError } = await api.post(endpoint, {
        ...formData,
        estimated_cost: parseFloat(formData.estimated_cost),
        status,
        approved_at,
      });

      if (insertError) throw insertError;

      // Files go up once the request exists; a failed upload keeps the request and says so.
      if (newFiles.length && created?.id) {
        const { error: fileError } = await uploadPurchaseRequestFiles(created.id, newFiles);
        if (fileError) setError(`Request saved, but the files were not added: ${fileError.message}. Open the request to add them again.`);
      }
      setNewFiles([]);
      setSuccess(successMsg);
      setShowCreateForm(false);
      setFormData({
        item_name: '',
        category: 'Chemicals',
        quantity: 1,
        purpose: '',
        estimated_cost: '',
        vendor_name: '',
        link: '',
        manufacturer_part_no: '',
        volume: '',
        duration_of_consumption: '',
        project_code: '',
      });
      fetchRequests();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const rejectRequest = async () => {
    if (!selectedRequest || !rejectionReason.trim()) {
      setError('Rejection reason is required');
      return;
    }

    setError('');
    setSuccess('');

    const { error: updateError } = await api.put('/api/admin/purchase-requests/' + selectedRequest.id + '/reject', {
      rejection_reason: rejectionReason,
    });

    if (!updateError) {
      setSuccess('Request rejected');
      setShowRejectModal(false);
      setSelectedRequest(null);
      setRejectionReason('');
      fetchRequests();
    } else {
      setError(typeof updateError === 'string' ? updateError : updateError.message);
    }
  };

  const updateStatus = async () => {
    if (!selectedRequest || !newStatus) return;

    setError('');
    setSuccess('');

    try {
      const { error: updateError } = await api.put('/api/admin/purchase-requests/' + selectedRequest.id + '/status', {
        status: newStatus,
      });

      if (updateError) throw updateError;

      setSuccess(`Status updated to ${newStatus.replace(/_/g, ' ')}`);

      setShowStatusModal(false);
      setSelectedRequest(null);
      setNewStatus('');
      fetchRequests();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const saveProcurementDetails = async () => {
    if (!selectedRequest) return;

    setError('');
    setSuccess('');

    try {
      const { error: saveError } = await api.post('/api/admin/purchase-requests/' + selectedRequest.id + '/procurement', procurementDetails);

      if (saveError) throw saveError;

      setSuccess('Procurement details saved successfully');
      setShowProcurementModal(false);
      setSelectedRequest(null);
      resetProcurementDetails();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const openProcurementModal = async (request: PurchaseRequest) => {
    setSelectedRequest(request);

    const { data } = await api.get('/api/admin/purchase-requests/' + request.id + '/procurement');

    if (data) {
      setProcurementDetails({
        id: data.id,
        approved_cost: data.approved_cost,
        vendor_contact: data.vendor_contact || '',
        po_number: data.po_number || '',
        order_date: data.order_date || '',
        expected_delivery_date: data.expected_delivery_date || '',
        dispatch_date: data.dispatch_date || '',
        tracking_id: data.tracking_id || '',
        remarks: data.remarks || '',
      });
    } else {
      resetProcurementDetails();
    }

    setShowProcurementModal(true);
  };

  const resetProcurementDetails = () => {
    setProcurementDetails({
      approved_cost: null,
      vendor_contact: '',
      po_number: '',
      order_date: '',
      expected_delivery_date: '',
      dispatch_date: '',
      tracking_id: '',
      remarks: '',
    });
  };

  const getAvailableStatuses = (currentStatus: string) => {
    const workflow: Record<string, string[]> = {
      approved: ['ordered', 'in_transit', 'received'],
      ordered: ['in_transit', 'received'],
      in_transit: ['received'],
    };
    return workflow[currentStatus] || [];
  };

  const handleCardClick = (request: PurchaseRequest) => {
    setSelectedRequest(request);
    setShowDetailModal(true);
  };

  const closeDetailModal = () => {
    setShowDetailModal(false);
    setSelectedRequest(null);
  };

  const canApprove = hasPermission('approve_procurement');
  const seesAll = hasPermission('view_procurement');
  const inr = (n: number | null | undefined) =>
    n || n === 0 ? `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
  const fmtDate = (d: string) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtDateTime = (d: string) => new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  const emptyForm = {
    item_name: '', category: 'Chemicals', quantity: 1, purpose: '', estimated_cost: '', vendor_name: '', link: '',
    manufacturer_part_no: '', volume: '', duration_of_consumption: '', project_code: '',
  };
  const closeCreate = () => { setShowCreateForm(false); setFormData(emptyForm); setNewFiles([]); };

  const q = filters.search.toLowerCase();
  const filteredRequests = requests.filter((request) => {
    const matchSearch = !q || request.item_name.toLowerCase().includes(q) || request.category.toLowerCase().includes(q)
      || (request.vendor_name || '').toLowerCase().includes(q) || (request.user_profiles?.full_name || '').toLowerCase().includes(q);
    const matchUser = !filters.user || request.user_profiles?.full_name === filters.user;
    const matchDate = !filters.date || request.created_at.startsWith(filters.date);
    return matchSearch && matchUser && matchDate;
  });
  filteredRequests.sort((a, b) => {
    switch (filters.sortBy) {
      case 'oldest': return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      case 'status': {
        const order: Record<string, number> = { submitted: 1, ordered: 2, in_transit: 3, received: 4, approved: 5, rejected: 6 };
        return (order[a.status] || 99) - (order[b.status] || 99);
      }
      case 'name': return (a.user_profiles?.full_name || '').localeCompare(b.user_profiles?.full_name || '');
      default: return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    }
  });
  const filtersActive = !!(filters.search || filters.user || filters.date || filters.sortBy !== 'newest');
  const count = (st: string) => requests.filter((r) => r.status === st).length;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <PageHeader
        title={seesAll ? 'Procurement' : 'Purchase Requests'}
        subtitle={seesAll ? 'Approve purchase requests and track orders through to inventory.' : 'Raise purchase requests and follow them from approval to delivery.'}
        action={
          <Button onClick={() => { setFormData(emptyForm); setShowCreateForm(true); setError(''); setSuccess(''); }} leftIcon={<Plus className="w-4 h-4" />}>
            New Purchase Request
          </Button>
        }
      />

      {error && <Alert onClose={() => setError('')}>{error}</Alert>}
      {success && <Alert variant="success" onClose={() => setSuccess('')}>{success}</Alert>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title="Submitted" icon={FileText} value={count('submitted')} color={count('submitted') ? 'amber' : 'gray'} subtitle={canApprove ? 'Waiting for approval' : 'Awaiting approval'} />
        <StatCard title="Approved" icon={Check} value={count('approved')} subtitle="Ready to order" />
        <StatCard title="Ordered" icon={ShoppingCart} value={count('ordered')} subtitle="With the vendor" />
        <StatCard title="In transit" icon={Truck} value={count('in_transit')} subtitle="On the way" />
      </div>

      <FilterBar
        searchValue={filters.search}
        onSearchChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
        onSearchClear={() => setFilters((prev) => ({ ...prev, search: '' }))}
        searchPlaceholder="Search items, categories, vendors…"
        actions={filtersActive ? (
          <Button size="sm" variant="ghost" onClick={() => setFilters({ search: '', user: '', date: '', sortBy: 'newest' })}>Clear filters</Button>
        ) : undefined}
      >
        {canApprove && (
          <div className="w-full sm:w-48">
            <PersonSelect ariaLabel="Requested by" value={filters.user} onChange={(v) => setFilters((prev) => ({ ...prev, user: v }))}
              emptyOption="Everyone"
              options={Array.from(new Set(requests.map((r) => r.user_profiles?.full_name))).filter((n): n is string => !!n).map((n) => ({ value: n, label: n }))} />
          </div>
        )}
        <div className="w-full sm:w-44">
          <Input type="date" aria-label="Requested on" title="Requested on" value={filters.date} onChange={(e) => setFilters((prev) => ({ ...prev, date: e.target.value }))} />
        </div>
        <div className="w-full sm:w-40">
          <Select aria-label="Sort" value={filters.sortBy} onChange={(e) => setFilters((prev) => ({ ...prev, sortBy: e.target.value }))}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="status">By status</option>
            <option value="name">Requester (A–Z)</option>
          </Select>
        </div>
      </FilterBar>

      {filteredRequests.length === 0 ? (
        <EmptyState icon={ShoppingCart} title={requests.length ? 'No purchase requests match your filters' : 'No purchase requests yet'}
          description={requests.length ? 'Change or clear the filters to see more.' : 'Use New Purchase Request to ask for an item.'} />
      ) : (
        <TableContainer>
          <Table>
            <TableHeader>
              <tr>
                <TableHead>Item</TableHead>
                {seesAll && <TableHead>Requested by</TableHead>}
                <TableHead className="text-right">Est. cost</TableHead>
                <TableHead className="hidden lg:table-cell">Vendor</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Submitted</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {filteredRequests.map((request) => (
                <TableRow key={request.id} className="cursor-pointer" onClick={() => handleCardClick(request)}>
                  <TableCell>
                    <p className="font-medium text-gray-900 dark:text-slate-100">{request.item_name}</p>
                    <p className="text-xs text-gray-500 dark:text-slate-400">{request.category} · qty {request.quantity}</p>
                    {request.rejection_reason && <p className="text-xs text-red-600 dark:text-red-400 mt-0.5 truncate max-w-xs" title={request.rejection_reason}>Rejected: {request.rejection_reason}</p>}
                  </TableCell>
                  {seesAll && (
                    <TableCell>
                      <p className="text-gray-900 dark:text-slate-100">{request.user_profiles?.full_name}</p>
                      {request.user_profiles?.department && <p className="text-xs text-gray-500 dark:text-slate-400">{request.user_profiles.department}</p>}
                    </TableCell>
                  )}
                  <TableCell className="text-right whitespace-nowrap">{request.estimated_cost ? inr(request.estimated_cost) : '—'}</TableCell>
                  <TableCell className="hidden lg:table-cell">{request.vendor_name || '—'}</TableCell>
                  <TableCell><StatusBadge status={request.status} label={request.status.replace(/_/g, ' ')} /></TableCell>
                  <TableCell className="hidden md:table-cell whitespace-nowrap text-gray-500 dark:text-slate-400">{fmtDate(request.created_at)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="inline-flex gap-2">
                      {(request.status === 'submitted' || request.status === 'draft') && canApprove && (
                        <>
                          <Button size="sm" variant="success" leftIcon={<Check className="w-3.5 h-3.5" />}
                            onClick={() => { setError(''); setSuccess(''); setApprovingRequest(request); }}>Approve</Button>
                          <Button size="sm" variant="outline" leftIcon={<X className="w-3.5 h-3.5" />}
                            onClick={() => { setSelectedRequest(request); setShowRejectModal(true); }}>Reject</Button>
                        </>
                      )}
                      {['approved', 'ordered', 'in_transit', 'received'].includes(request.status) && hasPermission('manage_procurement') && (
                        <Button size="sm" variant="outline" leftIcon={<FileText className="w-3.5 h-3.5" />} onClick={() => openProcurementModal(request)}>Order details</Button>
                      )}
                      {canApprove && getAvailableStatuses(request.status).length > 0 && (
                        <Button size="sm" variant="outline" leftIcon={<Truck className="w-3.5 h-3.5" />}
                          onClick={() => { setSelectedRequest(request); setNewStatus(getAvailableStatuses(request.status)[0]); setShowStatusModal(true); }}>Update status</Button>
                      )}
                      <Button size="sm" variant="ghost" leftIcon={<Eye className="w-3.5 h-3.5" />} onClick={() => handleCardClick(request)}>Details</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {approvingRequest && (
        <ProcurementApproveModal
          request={approvingRequest}
          onClose={() => setApprovingRequest(null)}
          onApproved={(message) => { setApprovingRequest(null); setSuccess(message); fetchRequests(); }}
        />
      )}

      <Modal
        open={showCreateForm}
        onClose={closeCreate}
        size="lg"
        title="New purchase request"
        subtitle={canApprove ? 'Requests you create are approved straight away, so a project code is required.' : 'Your request goes to an approver.'}
        footer={<>
          <Button variant="outline" type="button" onClick={closeCreate}>Cancel</Button>
          <Button type="submit" form="purchase-form" isLoading={submitting}>{canApprove ? 'Create & approve' : 'Submit request'}</Button>
        </>}
      >
        <form id="purchase-form" onSubmit={handleCreateRequest} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <Input label="Product name *" required value={formData.item_name} onChange={(e) => setFormData({ ...formData, item_name: e.target.value })} placeholder="What do you need?" />
          </div>
          <Select label="Category *" required value={formData.category} onChange={(e) => setFormData({ ...formData, category: e.target.value })}>
            {['Chemicals', 'Electronics', 'Appliances', 'Computer Peripherals', 'Equipments', 'Consumables', 'Others'].map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Input label="Quantity *" type="number" required min="1" value={formData.quantity} onChange={(e) => setFormData({ ...formData, quantity: parseInt(e.target.value) })} />
          <Input label="Estimated cost (₹) *" type="number" required step="0.01" min="0" value={formData.estimated_cost} onChange={(e) => setFormData({ ...formData, estimated_cost: e.target.value })} placeholder="0.00" />
          <Input label={`Project code${canApprove ? ' *' : ''}`} required={canApprove} value={formData.project_code} onChange={(e) => setFormData({ ...formData, project_code: e.target.value })} placeholder="Project code" />
          <Input label="Vendor" value={formData.vendor_name} onChange={(e) => setFormData({ ...formData, vendor_name: e.target.value })} placeholder="Vendor name" />
          <Input label="Product link" type="url" value={formData.link} onChange={(e) => setFormData({ ...formData, link: e.target.value })} placeholder="https://…" />
          <Input label="Manufacturer part no." value={formData.manufacturer_part_no} onChange={(e) => setFormData({ ...formData, manufacturer_part_no: e.target.value })} />
          <Input label="Volume" value={formData.volume} onChange={(e) => setFormData({ ...formData, volume: e.target.value })} placeholder="e.g. 500 ml, 1 L" />
          <div className="sm:col-span-2">
            <Input label="Duration of consumption" value={formData.duration_of_consumption} onChange={(e) => setFormData({ ...formData, duration_of_consumption: e.target.value })} placeholder="e.g. 6 months" />
          </div>
          <div className="sm:col-span-2">
            <Textarea label="Purpose *" required rows={3} value={formData.purpose} onChange={(e) => setFormData({ ...formData, purpose: e.target.value })} placeholder="What is it for?" />
          </div>
          <div className="sm:col-span-2">
            <PurchaseRequestFilePicker files={newFiles} onChange={setNewFiles} />
          </div>
        </form>
      </Modal>

      <Modal
        open={showRejectModal && !!selectedRequest}
        onClose={() => { setShowRejectModal(false); setSelectedRequest(null); setRejectionReason(''); }}
        size="sm"
        title="Reject purchase request"
        subtitle={selectedRequest?.item_name}
        footer={<>
          <Button variant="outline" onClick={() => { setShowRejectModal(false); setSelectedRequest(null); setRejectionReason(''); }}>Cancel</Button>
          <Button variant="danger" onClick={rejectRequest}>Reject request</Button>
        </>}
      >
        <Textarea label="Reason *" rows={4} value={rejectionReason} onChange={(e) => setRejectionReason(e.target.value)} placeholder="Why is this request rejected?" />
      </Modal>

      <Modal
        open={showProcurementModal && !!selectedRequest}
        onClose={() => { setShowProcurementModal(false); setSelectedRequest(null); resetProcurementDetails(); }}
        size="lg"
        title="Order details"
        subtitle={selectedRequest?.item_name}
        footer={<>
          <Button variant="outline" onClick={() => { setShowProcurementModal(false); setSelectedRequest(null); resetProcurementDetails(); }}>Cancel</Button>
          <Button onClick={saveProcurementDetails}>Save details</Button>
        </>}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input label="Approved cost (₹)" type="number" step="0.01" value={procurementDetails.approved_cost || ''}
            onChange={(e) => setProcurementDetails({ ...procurementDetails, approved_cost: parseFloat(e.target.value) || null })} />
          <Input label="PO number" value={procurementDetails.po_number} onChange={(e) => setProcurementDetails({ ...procurementDetails, po_number: e.target.value })} />
          <Input label="Vendor contact" value={procurementDetails.vendor_contact} onChange={(e) => setProcurementDetails({ ...procurementDetails, vendor_contact: e.target.value })} />
          <Input label="Order date" type="date" value={procurementDetails.order_date} onChange={(e) => setProcurementDetails({ ...procurementDetails, order_date: e.target.value })} />
          <Input label="Expected delivery" type="date" value={procurementDetails.expected_delivery_date} onChange={(e) => setProcurementDetails({ ...procurementDetails, expected_delivery_date: e.target.value })} />
          <Input label="Dispatch date" type="date" value={procurementDetails.dispatch_date} onChange={(e) => setProcurementDetails({ ...procurementDetails, dispatch_date: e.target.value })} />
          <div className="sm:col-span-2">
            <Input label="Tracking ID" value={procurementDetails.tracking_id} onChange={(e) => setProcurementDetails({ ...procurementDetails, tracking_id: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <Textarea label="Remarks" rows={3} value={procurementDetails.remarks} onChange={(e) => setProcurementDetails({ ...procurementDetails, remarks: e.target.value })} />
          </div>
        </div>
      </Modal>

      <Modal
        open={showStatusModal && !!selectedRequest}
        onClose={() => { setShowStatusModal(false); setSelectedRequest(null); setNewStatus(''); }}
        size="sm"
        title="Update status"
        subtitle={selectedRequest?.item_name}
        footer={<>
          <Button variant="outline" onClick={() => { setShowStatusModal(false); setSelectedRequest(null); setNewStatus(''); }}>Cancel</Button>
          <Button onClick={updateStatus}>Update</Button>
        </>}
      >
        <Select label="New status" value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
          {selectedRequest && getAvailableStatuses(selectedRequest.status).map((st) => (
            <option key={st} value={st}>{st.replace(/_/g, ' ')}</option>
          ))}
        </Select>
      </Modal>

      <Modal
        open={showDetailModal && !!selectedRequest}
        onClose={closeDetailModal}
        size="lg"
        icon={<Package className="h-5 w-5" />}
        title={selectedRequest?.item_name || 'Request'}
        subtitle={selectedRequest ? `${selectedRequest.category} · requested by ${selectedRequest.user_profiles?.full_name || '—'}` : undefined}
        footer={<Button variant="outline" onClick={closeDetailModal}>Close</Button>}
      >
        {selectedRequest && (
          <div className="space-y-5">
            {selectedRequest.status === 'rejected' && selectedRequest.rejection_reason && (
              <Alert>Rejected: {selectedRequest.rejection_reason}</Alert>
            )}
            <div className="flex items-center gap-3">
              <StatusBadge status={selectedRequest.status} label={selectedRequest.status.replace(/_/g, ' ')} />
              <span className="text-2xl font-bold text-gray-900 dark:text-slate-100">{inr(selectedRequest.estimated_cost)}</span>
              <span className="text-xs text-gray-500 dark:text-slate-400">estimated</span>
            </div>
            <DetailSection title="Item">
              <DetailRow label="Quantity" value={selectedRequest.quantity} />
              <DetailRow label="Volume" value={selectedRequest.volume} />
              <DetailRow label="Consumption" value={selectedRequest.duration_of_consumption} />
              <DetailRow label="Part no." value={selectedRequest.manufacturer_part_no} />
              <DetailRow label="Link" value={selectedRequest.link ? (
                <a href={selectedRequest.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline break-all">
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />{selectedRequest.link}
                </a>
              ) : null} />
            </DetailSection>
            <DetailSection title="Project and vendor">
              <DetailRow label="Project code" value={selectedRequest.project_code} />
              <DetailRow label="Vendor" value={selectedRequest.vendor_name} />
              <DetailRow label="Purpose" value={selectedRequest.purpose} />
            </DetailSection>
            <DetailSection title="Requester and decision">
              <DetailRow label="Requested by" value={[selectedRequest.user_profiles?.full_name, selectedRequest.user_profiles?.department].filter(Boolean).join(' · ')} />
              <DetailRow label="Email" value={selectedRequest.user_profiles?.email} />
              {selectedRequest.approver_name && (selectedRequest.status === 'approved' || selectedRequest.status === 'rejected') && (
                <DetailRow label={selectedRequest.status === 'approved' ? 'Approved by' : 'Rejected by'}
                  value={`${selectedRequest.approver_name}${selectedRequest.approved_at ? ` · ${fmtDateTime(selectedRequest.approved_at)}` : ''}`} />
              )}
              <DetailRow label="Created" value={fmtDateTime(selectedRequest.created_at)} />
              <DetailRow label="Last updated" value={fmtDateTime(selectedRequest.updated_at)} />
              <DetailRow label="Attachment" value={selectedRequest.attachment_url ? (
                <a href={selectedRequest.attachment_url} target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 hover:underline">View attachment</a>
              ) : null} />
            </DetailSection>
            <PurchaseRequestFileList requestId={selectedRequest.id}
              canAdd={selectedRequest.requested_by === profile?.id || ['admin', 'super_admin'].includes(profile?.user_role || '') || hasPermission('manage_procurement')} />
          </div>
        )}
      </Modal>
    </div>
  );
}
