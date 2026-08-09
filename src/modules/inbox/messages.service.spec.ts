import { Test } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { MessagesService } from './messages.service';
import { Message } from './schemas/message.schema';
import type { MessageFolder } from './schemas/message.schema';
import { CreateMessageDto } from './dto/create-message.dto';

describe('MessagesService', () => {
  let service: MessagesService;

  // Mongoose's chained query builder (`find().sort().exec()`,
  // `findById().exec()`) has no simple typed mock shape, so this stays
  // loosely typed rather than fighting the chain with a full Model<> mock.
  const mockModel: {
    create: jest.Mock;
    find: jest.Mock;
    findById: jest.Mock;
  } = {
    create: jest.fn(),
    find: jest.fn(),
    findById: jest.fn(),
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MessagesService,
        { provide: getModelToken(Message.name), useValue: mockModel },
      ],
    }).compile();
    service = module.get(MessagesService);
    jest.clearAllMocks();
  });

  describe('send', () => {
    it('creates a sent copy for the sender and an inbox copy for the recipient', async () => {
      mockModel.create
        .mockResolvedValueOnce({ _id: 's1', folder: 'sent' })
        .mockResolvedValueOnce({ _id: 'i1', folder: 'inbox' });

      const dto: CreateMessageDto = {
        toUserId: 'user-2',
        subject: 'Hi',
        body: 'Hello there',
      };
      const result = await service.send('user-1', dto);

      expect(mockModel.create).toHaveBeenCalledTimes(2);
      expect(mockModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          fromUserId: 'user-1',
          toUserId: 'user-2',
          folder: 'sent',
          read: true,
        }),
      );
      expect(mockModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          fromUserId: 'user-1',
          toUserId: 'user-2',
          folder: 'inbox',
          read: false,
        }),
      );
      expect(result.folder).toBe('sent');
    });

    it('creates a single drafts-folder document when dto.draft is true', async () => {
      mockModel.create.mockResolvedValue({ _id: 'd1', folder: 'drafts' });

      const dto: CreateMessageDto = {
        toUserId: 'user-2',
        subject: 'Draft',
        body: 'WIP',
        draft: true,
      };
      await service.send('user-1', dto);

      expect(mockModel.create).toHaveBeenCalledTimes(1);
      expect(mockModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ folder: 'drafts' }),
      );
    });
  });

  describe('findAll', () => {
    const exec = jest.fn();
    beforeEach(() => {
      mockModel.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({ exec }),
      });
    });

    it("defaults to the current user's inbox when no folder is given", async () => {
      exec.mockResolvedValue([]);
      await service.findAll('user-1');
      expect(mockModel.find).toHaveBeenCalledWith({ toUserId: 'user-1' });
    });

    it('queries by fromUserId for the sent folder', async () => {
      exec.mockResolvedValue([]);
      await service.findAll('user-1', 'sent');
      expect(mockModel.find).toHaveBeenCalledWith({
        fromUserId: 'user-1',
        folder: 'sent',
      });
    });

    it('queries by fromUserId for the drafts folder', async () => {
      exec.mockResolvedValue([]);
      await service.findAll('user-1', 'drafts');
      expect(mockModel.find).toHaveBeenCalledWith({
        fromUserId: 'user-1',
        folder: 'drafts',
      });
    });

    it('applies an explicit folder filter alongside toUserId for non-sent/drafts folders', async () => {
      exec.mockResolvedValue([]);
      await service.findAll('user-1', 'archive');
      expect(mockModel.find).toHaveBeenCalledWith({
        toUserId: 'user-1',
        folder: 'archive',
      });
    });
  });

  describe('findOne', () => {
    it('marks an unread inbox message as read when the recipient opens it', async () => {
      const save = jest.fn();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          fromUserId: 'user-2',
          toUserId: 'user-1',
          read: false,
          save,
        }),
      });

      const message = await service.findOne('m1', 'user-1');

      expect(message.read).toBe(true);
      expect(save).toHaveBeenCalled();
    });

    it('does not re-save an already-read message', async () => {
      const save = jest.fn();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          fromUserId: 'user-2',
          toUserId: 'user-1',
          read: true,
          save,
        }),
      });

      await service.findOne('m1', 'user-1');

      expect(save).not.toHaveBeenCalled();
    });

    it('does not mark a message as read when the sender views their own sent copy', async () => {
      const save = jest.fn();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          fromUserId: 'user-1',
          toUserId: 'user-2',
          read: false,
          save,
        }),
      });

      const message = await service.findOne('m1', 'user-1');

      expect(message.read).toBe(false);
      expect(save).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the message does not exist', async () => {
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(service.findOne('missing-id', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException when the caller is neither sender nor recipient', async () => {
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          fromUserId: 'user-2',
          toUserId: 'user-3',
          read: false,
          save: jest.fn(),
        }),
      });

      await expect(service.findOne('m1', 'user-1')).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('toggleStar / archive / moveToTrash / addAttachment', () => {
    // Same convention as findOne's mocks above: a loosely-shaped fake
    // document rather than a full Model<> mock, since the chained
    // findById().exec() builder has no simple typed mock shape. `folder` is
    // still pinned to the real MessageFolder union and `save`'s `this` to
    // FakeMessage rather than `any`, since those types already exist.
    interface FakeMessage {
      fromUserId: string;
      toUserId: string;
      starred: boolean;
      folder: MessageFolder;
      attachments: string[];
      save: jest.Mock;
    }

    const buildMessage = (): FakeMessage => ({
      fromUserId: 'user-1',
      toUserId: 'user-2',
      starred: false,
      folder: 'sent',
      attachments: [],
      save: jest.fn().mockImplementation(function (this: FakeMessage) {
        return this;
      }),
    });

    it('toggles starred on the participant-owned copy', async () => {
      const message = buildMessage();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(message),
      });

      const result = await service.toggleStar('m1', 'user-1');

      expect(result.starred).toBe(true);
      expect(message.save).toHaveBeenCalled();
    });

    it('moves a message to the archive folder', async () => {
      const message = buildMessage();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(message),
      });

      const result = await service.archive('m1', 'user-1');

      expect(result.folder).toBe('archive');
    });

    it('soft-deletes a message to the trash folder', async () => {
      const message = buildMessage();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(message),
      });

      const result = await service.moveToTrash('m1', 'user-1');

      expect(result.folder).toBe('trash');
    });

    it('appends an uploaded attachment URL', async () => {
      const message = buildMessage();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(message),
      });

      const result = await service.addAttachment(
        'm1',
        'user-1',
        'https://res.cloudinary.com/x/file.pdf',
      );

      expect(result.attachments).toContain(
        'https://res.cloudinary.com/x/file.pdf',
      );
    });

    it('denies a non-participant from acting on the message', async () => {
      const message = buildMessage();
      mockModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(message),
      });

      await expect(service.toggleStar('m1', 'user-3')).rejects.toThrow(
        'Not a participant in this message',
      );
    });
  });
});
