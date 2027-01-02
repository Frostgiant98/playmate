import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('players', '0001_initial'),
        ('rooms', '0002_room_game_state_room_rematch_requested_by'),
    ]

    operations = [
        migrations.CreateModel(
            name='RoomSeat',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('slot', models.PositiveSmallIntegerField()),
                ('player', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='ludo_seats', to='players.guestplayer')),
                ('room', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='ludo_seats', to='rooms.room')),
            ],
            options={'ordering': ['slot']},
        ),
        migrations.AddConstraint(
            model_name='roomseat',
            constraint=models.UniqueConstraint(fields=('room', 'player'), name='unique_ludo_room_player'),
        ),
        migrations.AddConstraint(
            model_name='roomseat',
            constraint=models.UniqueConstraint(fields=('room', 'slot'), name='unique_ludo_room_slot'),
        ),
        migrations.AddConstraint(
            model_name='roomseat',
            constraint=models.CheckConstraint(condition=models.Q(('slot__gte', 1), ('slot__lte', 4)), name='ludo_slot_1_to_4'),
        ),
    ]
