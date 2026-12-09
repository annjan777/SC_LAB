import { useEffect, useState } from 'react';
import PersonSelect from '../../components/PersonSelect';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { Calendar, Check, X, AlertCircle, Plus, Edit2, Trash2, Clock, CheckCircle2, XCircle } from 'lucide-react';
import {
  PageHeader,
  Button,
  Select,
  Input,
  Textarea,
  Modal,
  Alert,
  StatCard,
  FilterBar,
  TableContainer,
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  StatusBadge,
  EmptyState,
} from '../../components/ui';

interface LeaveRequest {
  id: string;
  leave_type: string;
  from_date: string;
  to_date: string;
  reason: string;
  status: string;
  requested_by: string;
  created_at: string;
  user_profiles: {
    full_name: string;
    department: string;
  };
}

export default function AdminLeavesPage() {
  const { profile, hasPermission } = useAuth();
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<LeaveRequest | null>(null);
  const [remarks, setRemarks] = useState('');
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [filters, setFilters] = useState({ search: '', user: '', date: '', sortBy: 'newest' });

  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editingRequest, setEditingRequest] = useState<LeaveRequest | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [requestToDelete, setRequestToDelete] = useState<LeaveRequest | null>(null);

  const [formData, setFormData] = useState({
    leave_type: 'casual',
    from_date: '',
    to_date: '',
    reason: '',
  });

  useEffect(() => {
    fetchRequests();
  }, []);

  const fetchRequests = async () => {
    setLoading(true);
    setError(null);

    // Members without view_leaves only get their own requests, via the self-service
    // endpoint — the admin endpoint (all requests, cross-user) is RBAC-restricted to elevated roles.
    const endpoint = hasPermission('view_leaves') ? '/api/admin/leave-requests' : '/api/leave-requests';
    const { data, error } = await api.get(endpoint, { order: 'created_at', ascending: 'false' });

    if (error) {
      console.error('Error fetching leave requests:', error);
      setError(`Failed to load leave requests: ${typeof error === 'string' ? error : error.message}`);
      setRequests([]);
    } else if (data) {
      setRequests(data as any);
    }

    setLoading(false);
  };

  const approveRequest = async (requestId: string) => {
    const { error } = await api.put('/api/admin/leave-requests/' + requestId + '/approve', {});

    if (error) {
      console.error('Error approving leave request:', error);
      setError(`Failed to approve request: ${typeof error === 'string' ? error : error.message}`);
    } else {
      fetchRequests();
    }
  };

  const rejectRequest = async () => {
    if (!selectedRequest) return;

    const { error } = await api.put('/api/admin/leave-requests/' + selectedRequest.id + '/reject', {
      admin_remarks: remarks,
    });

    if (error) {
      console.error('Error rejecting leave request:', error);
      setError(`Failed to reject request: ${typeof error === 'string' ? error : error.message}`);
    } else {
      setShowRejectModal(false);
      setSelectedRequest(null);
      setRemarks('');
      fetchRequests();
    }
  };

  const handleSubmit = async (e: any) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    if (new Date(formData.to_date) < new Date(formData.from_date)) {
      setError('End date must be after start date');
      setSubmitting(false);
      return;
    }

    try {
      const endpoint = hasPermission('view_leaves') ? '/api/admin/leave-requests' : '/api/leave-requests';
      if (editingRequest) {
        const { error } = await api.put(endpoint + '/' + editingRequest.id, formData);
        if (error) throw error;
      } else {
        const { error } = await api.post(endpoint, {
          ...formData,
          status: 'pending',
        });
        if (error) throw error;
      }

      setShowForm(false);
      setEditingRequest(null);
      setFormData({
        leave_type: 'casual',
        from_date: '',
        to_date: '',
        reason: '',
      });
      await fetchRequests();
    } catch (err: any) {
      setError(err.message || 'Failed to save request');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = (request: LeaveRequest) => {
    setEditingRequest(request);
    setFormData({
      leave_type: request.leave_type,
      from_date: request.from_date.split('T')[0],
      to_date: request.to_date.split('T')[0],
      reason: request.reason,
    });
    setShowForm(true);
  };

  const confirmDelete = (request: LeaveRequest) => {
    setRequestToDelete(request);
    setShowDeleteModal(true);
  };

  const handleDelete = async () => {
    if (!requestToDelete) return;
    try {
      // Members delete their own pending request through the self-service route (the admin route is admin-only).
      const { error } = await api.delete(ownEndpoint + '/' + requestToDelete.id);
      if (error) throw error;
      setShowDeleteModal(false);
      setRequestToDelete(null);
      await fetchRequests();
    } catch (err: any) {
      setError(err.message || 'Failed to delete request');
      setShowDeleteModal(false);
      setRequestToDelete(null);
    }
  };

  const calculateDays = (fromDate: string, toDate: string) => {
    const from = new Date(fromDate);
    const to = new Date(toDate);
    const diffTime = Math.abs(to.getTime() - from.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
    return diffDays;
  };

  const canApprove = hasPermission('approve_leaves');
  // Mirrors the server rule: members book casual leave from tomorrow (India date); approvers are exempt.
  const tomorrowIST = new Date(Date.now() + (5.5 + 24) * 3600_000).toISOString().slice(0, 10);
  const casualNeedsNotice = formData.leave_type === 'casual' && !canApprove;
  const ownEndpoint = hasPermission('view_leaves') ? '/api/admin/leave-requests' : '/api/leave-requests';
  const fmtDate = (d: string) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  const filteredRequests = requests.filter((request) => {
    const q = filters.search.toLowerCase();
    const matchSearch = !q || request.leave_type.toLowerCase().includes(q) || (request.reason || '').toLowerCase().includes(q)
      || (request.user_profiles?.full_name || '').toLowerCase().includes(q);
    const matchUser = !filters.user || request.user_profiles?.full_name === filters.user;
    let matchDate = true;
    if (filters.date) {
      const filterD = new Date(filters.date); const fromD = new Date(request.from_date); const toD = new Date(request.to_date);
      filterD.setHours(0, 0, 0, 0); fromD.setHours(0, 0, 0, 0); toD.setHours(0, 0, 0, 0);
      matchDate = filterD >= fromD && filterD <= toD;
    }
    return matchSearch && matchUser && matchDate;
  });
  filteredRequests.sort((a, b) => {
    switch (filters.sortBy) {
      case 'oldest': return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      case 'status': {
        const order: Record<string, number> = { pending: 1, approved: 2, rejected: 3 };
        return (order[a.status] || 99) - (order[b.status] || 99);
      }
      case 'name': return (a.user_profiles?.full_name || '').localeCompare(b.user_profiles?.full_name || '');
      default: return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    }
  });
  const filtersActive = !!(filters.search || filters.user || filters.date || filters.sortBy !== 'newest');
  const closeForm = () => { setShowForm(false); setEditingRequest(null); };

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
        title={canApprove ? 'Leave Approvals' : 'Leave Requests'}
        subtitle={canApprove ? 'Review and decide leave requests from the lab.' : 'Apply for leave and follow your requests.'}
        action={
          hasPermission('create_leave_request') ? (
            <Button
              onClick={() => {
                setEditingRequest(null);
                setFormData({ leave_type: 'casual', from_date: '', to_date: '', reason: '' });
                setShowForm(true);
              }}
              leftIcon={<Plus className="w-4 h-4" />}
            >
              New Request
            </Button>
          ) : undefined
        }
      />

      {error && (
        <Alert action={<Button size="sm" variant="outline" onClick={fetchRequests}>Retry</Button>} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <StatCard title="Pending" icon={Clock} value={requests.filter((r) => r.status === 'pending').length} color="amber"
          subtitle={canApprove ? 'Waiting for a decision' : 'Awaiting approval'} />
        <StatCard title="Approved" icon={CheckCircle2} value={requests.filter((r) => r.status === 'approved').length} subtitle="All time" />
        <StatCard title="Rejected" icon={XCircle} value={requests.filter((r) => r.status === 'rejected').length} subtitle="All time" />
      </div>

      <FilterBar
        searchValue={filters.search}
        onSearchChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
        onSearchClear={() => setFilters((prev) => ({ ...prev, search: '' }))}
        searchPlaceholder={canApprove ? 'Search name, leave type or reason…' : 'Search leave type or reason…'}
        actions={filtersActive ? (
          <Button size="sm" variant="ghost" onClick={() => setFilters({ search: '', user: '', date: '', sortBy: 'newest' })}>Clear filters</Button>
        ) : undefined}
      >
        {canApprove && (
          <div className="w-full sm:w-48">
            <PersonSelect ariaLabel="Member" value={filters.user} onChange={(v) => setFilters((prev) => ({ ...prev, user: v }))}
              emptyOption="All members"
              options={Array.from(new Set(requests.map((r) => r.user_profiles?.full_name))).filter((n): n is string => !!n).map((n) => ({ value: n, label: n }))} />
          </div>
        )}
        <div className="w-full sm:w-44">
          <Input type="date" aria-label="On leave on date" title="Show leave covering this date" value={filters.date}
            onChange={(e) => setFilters((prev) => ({ ...prev, date: e.target.value }))} />
        </div>
        <div className="w-full sm:w-40">
          <Select aria-label="Sort" value={filters.sortBy} onChange={(e) => setFilters((prev) => ({ ...prev, sortBy: e.target.value }))}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="status">By status</option>
            <option value="name">Name (A–Z)</option>
          </Select>
        </div>
      </FilterBar>

      {filteredRequests.length === 0 ? (
        <EmptyState icon={Calendar} title={requests.length ? 'No leave requests match your filters' : 'No leave requests yet'}
          description={requests.length ? 'Change or clear the filters to see more.' : canApprove ? 'Requests from lab members appear here.' : 'Use New Request to apply for leave.'} />
      ) : (
        <TableContainer>
          <Table>
            <TableHeader>
              <tr>
                {canApprove && <TableHead>Member</TableHead>}
                <TableHead>Type</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead className="hidden lg:table-cell">Reason</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {filteredRequests.map((request) => (
                <TableRow key={request.id}>
                  {canApprove && (
                    <TableCell>
                      <p className="font-medium text-gray-900 dark:text-slate-100">{request.user_profiles?.full_name}</p>
                      <p className="text-xs text-gray-500 dark:text-slate-400">{request.user_profiles?.department || 'No department'}</p>
                    </TableCell>
                  )}
                  <TableCell className="capitalize">{request.leave_type.replace('_', ' ')}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <p className="text-gray-900 dark:text-slate-100">{fmtDate(request.from_date)} – {fmtDate(request.to_date)}</p>
                    <p className="text-xs text-gray-500 dark:text-slate-400">
                      {calculateDays(request.from_date, request.to_date)} day(s) · submitted {fmtDate(request.created_at)}
                    </p>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell max-w-xs">
                    <p className="truncate" title={request.reason}>{request.reason || '—'}</p>
                  </TableCell>
                  <TableCell><StatusBadge status={request.status} /></TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {request.status === 'pending' && (
                      canApprove ? (
                        <div className="inline-flex gap-2">
                          <Button size="sm" variant="success" leftIcon={<Check className="w-3.5 h-3.5" />} onClick={() => approveRequest(request.id)}>Approve</Button>
                          <Button size="sm" variant="outline" leftIcon={<X className="w-3.5 h-3.5" />}
                            onClick={() => { setSelectedRequest(request); setShowRejectModal(true); }}>Reject</Button>
                        </div>
                      ) : (
                        <div className="inline-flex gap-2">
                          <Button size="sm" variant="outline" leftIcon={<Edit2 className="w-3.5 h-3.5" />} onClick={() => handleEdit(request)}>Edit</Button>
                          <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700" leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                            onClick={() => confirmDelete(request)}>Delete</Button>
                        </div>
                      )
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Modal
        open={showRejectModal}
        onClose={() => { setShowRejectModal(false); setSelectedRequest(null); setRemarks(''); }}
        title="Reject leave request"
        subtitle={selectedRequest ? `${selectedRequest.user_profiles?.full_name} · ${fmtDate(selectedRequest.from_date)} – ${fmtDate(selectedRequest.to_date)}` : undefined}
        size="sm"
        footer={<>
          <Button variant="outline" onClick={() => { setShowRejectModal(false); setSelectedRequest(null); setRemarks(''); }}>Cancel</Button>
          <Button variant="danger" onClick={rejectRequest}>Reject request</Button>
        </>}
      >
        <Textarea label="Remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={4} placeholder="Tell the member why…" />
      </Modal>

      <Modal
        open={showDeleteModal && !!requestToDelete}
        onClose={() => { setShowDeleteModal(false); setRequestToDelete(null); }}
        title="Delete leave request?"
        icon={<AlertCircle className="h-5 w-5 text-red-600" />}
        size="sm"
        footer={<>
          <Button variant="outline" onClick={() => { setShowDeleteModal(false); setRequestToDelete(null); }}>Cancel</Button>
          <Button variant="danger" onClick={handleDelete}>Delete</Button>
        </>}
      >
        <p className="text-sm text-gray-700 dark:text-slate-300">This request will be removed. This cannot be undone.</p>
      </Modal>

      <Modal
        open={showForm}
        onClose={closeForm}
        title={editingRequest ? 'Edit leave request' : 'New leave request'}
        subtitle="Dates are inclusive. Overlapping requests are not allowed."
        footer={<>
          <Button variant="outline" type="button" onClick={closeForm}>Cancel</Button>
          <Button type="submit" form="leave-form" isLoading={submitting}>{editingRequest ? 'Save changes' : 'Submit request'}</Button>
        </>}
      >
        <form id="leave-form" onSubmit={handleSubmit} className="space-y-4">
          <Select label="Leave type *" value={formData.leave_type} onChange={(e) => setFormData({ ...formData, leave_type: e.target.value })}>
            <option value="casual">Casual leave</option>
            <option value="medical">Medical leave</option>
            <option value="academic">Academic leave</option>
          </Select>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="From *" type="date" required value={formData.from_date} onChange={(e) => setFormData({ ...formData, from_date: e.target.value })}
              min={casualNeedsNotice ? tomorrowIST : undefined} />
            <Input label="To *" type="date" required value={formData.to_date} onChange={(e) => setFormData({ ...formData, to_date: e.target.value })}
              min={formData.from_date || (casualNeedsNotice ? tomorrowIST : undefined)} />
          </div>
          {casualNeedsNotice && (
            <p className="text-xs text-gray-600 dark:text-slate-400">
              Casual leave must be applied for at least one day before it starts. For a sudden absence, ask an admin to record it.
            </p>
          )}
          <Textarea label="Reason *" required value={formData.reason} onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
            rows={3} placeholder="Reason for your leave…" />
        </form>
      </Modal>
    </div>
  );
}
