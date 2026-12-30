import type { NextRequest } from 'next/server';
import { deleteTracker, editTracker } from '@/lib/queries/mutate';

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  return editTracker(request, (await params).id);
}

export async function DELETE(request: NextRequest, { params }: Context) {
  return deleteTracker(request, (await params).id);
}
