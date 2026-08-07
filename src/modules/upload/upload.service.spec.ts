import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  v2 as cloudinary,
  UploadApiErrorResponse,
  UploadApiResponse,
} from 'cloudinary';
import { UploadService } from './upload.service';

type UploadCallback = (
  error?: UploadApiErrorResponse,
  result?: UploadApiResponse,
) => void;

jest.mock('cloudinary', () => ({
  v2: {
    config: jest.fn(),
    uploader: { upload_stream: jest.fn(), destroy: jest.fn() },
  },
}));

describe('UploadService', () => {
  let service: UploadService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        UploadService,
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('x') },
        },
      ],
    }).compile();
    service = module.get(UploadService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('resolves with the secure URL and public ID on success', async () => {
    (cloudinary.uploader.upload_stream as jest.Mock).mockImplementation(
      (_opts: unknown, callback: UploadCallback) => {
        callback(undefined, {
          secure_url: 'https://res.cloudinary.com/x/image/upload/y.jpg',
          public_id: 'bethy/y',
        } as UploadApiResponse);
        return { end: jest.fn() };
      },
    );

    const result = await service.uploadFile(Buffer.from('fake'), 'avatars');

    expect(result).toEqual({
      url: 'https://res.cloudinary.com/x/image/upload/y.jpg',
      publicId: 'bethy/y',
    });
  });

  it('rejects when Cloudinary returns an error', async () => {
    const error = { message: 'upload failed' } as UploadApiErrorResponse;
    (cloudinary.uploader.upload_stream as jest.Mock).mockImplementation(
      (_opts: unknown, callback: UploadCallback) => {
        callback(error);
        return { end: jest.fn() };
      },
    );

    await expect(
      service.uploadFile(Buffer.from('fake'), 'avatars'),
    ).rejects.toThrow(error.message);
  });

  it('deletes a file by public ID', async () => {
    (cloudinary.uploader.destroy as jest.Mock).mockResolvedValue({
      result: 'ok',
    });

    await expect(service.deleteFile('bethy/y')).resolves.toBeUndefined();
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('bethy/y');
  });
});
